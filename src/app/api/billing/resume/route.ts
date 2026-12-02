import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { getStripe, stripeConfigured, Stripe } from "@/lib/billing/stripe";
import { readBilling, syncSubscription, type Billing } from "@/lib/billing/subscription";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

const LIMIT = 10;
const WINDOW_MS = 60 * 60 * 1000;
const RESUMABLE = new Set(["active", "trialing", "past_due"]);

/**
 * POST → { ok: true } | { ok: true, already: true }
 *
 * Takes back a cancellation that has not happened yet: the plan keeps
 * renewing on its usual date. Nothing is charged today and no credits move.
 *
 * Not stripe.subscriptions.resume(): that call is for PAUSED subscriptions
 * and would start a new billing cycle. Clearing cancel_at_period_end (and an
 * end date set with cancel_at) is Stripe's way to undo a pending cancel.
 */
export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!stripeConfigured()) return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });

  const rate = await checkRateLimit(`billing:resume:${profile.id}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  let billing: Billing;
  try {
    billing = await readBilling(profile.id);
  } catch (error) {
    console.error("resume: billing read failed", error);
    return NextResponse.json({ error: "billing_unavailable" }, { status: 503 });
  }
  const subscriptionId = billing.stripeSubscriptionId;
  if (!subscriptionId) return NextResponse.json({ error: "no_subscription" }, { status: 409 });

  try {
    const stripe = getStripe();
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    if (!RESUMABLE.has(subscription.status)) {
      return NextResponse.json({ error: "subscription_ended" }, { status: 409 });
    }
    if (!subscription.cancel_at_period_end && !subscription.cancel_at) {
      return NextResponse.json({ ok: true, already: true });
    }
    /* Two plain updates, never both fields in one call: depending on how the
       cancel was made Stripe sets cancel_at, cancel_at_period_end or both,
       and clearing them one at a time works whatever it did. Both updates
       are naturally idempotent, so no idempotency key: a reused key would
       replay an older resume after a second cancel and change nothing. */
    if (subscription.cancel_at) {
      await stripe.subscriptions.update(subscriptionId, { cancel_at: "" });
    }
    let fresh = await stripe.subscriptions.retrieve(subscriptionId);
    if (fresh.cancel_at_period_end) {
      await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: false });
      fresh = await stripe.subscriptions.retrieve(subscriptionId);
    }
    if (fresh.cancel_at_period_end || fresh.cancel_at) {
      console.error("resume: cancellation still set after update");
      return NextResponse.json({ error: "resume_failed" }, { status: 502 });
    }
    // Written now from Stripe's current state so the page shows "Active" on
    // its next render; the customer.subscription.updated webhook agrees.
    await syncSubscription(fresh, profile.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) {
      console.error("resume failed:", error.code ?? error.type);
    } else {
      console.error("resume failed", error);
    }
    return NextResponse.json({ error: "resume_failed" }, { status: 502 });
  }
}
