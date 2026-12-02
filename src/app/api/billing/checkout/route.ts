import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { DEFAULT_TIER, tierFor } from "@/lib/billing/plans";
import { ensurePriceId, getStripe, stripeConfigured } from "@/lib/billing/stripe";
import {
  ensureStripeCustomer,
  expireOpenCheckouts,
  liveSubscriptionOf,
  readBilling,
  syncSubscription,
  type Billing,
} from "@/lib/billing/subscription";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

const LIMIT = 10;
const WINDOW_MS = 60 * 60 * 1000;

/**
 * POST { credits } → { url }
 *
 * Opens a Stripe Checkout for Pro at the chosen credit tier. An account that
 * already pays is answered with `change_tier` instead: changing tiers goes
 * through /api/billing/tier, never through a second subscription. "Already
 * pays" is asked of Stripe too, not only of our `plan` column, which lags
 * behind until the webhook lands.
 */
export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!stripeConfigured()) return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const wanted = typeof payload === "object" && payload ? (payload as { credits?: unknown }).credits : undefined;
  const tier = wanted === undefined ? DEFAULT_TIER : tierFor(wanted);
  if (!tier) return NextResponse.json({ error: "invalid_tier" }, { status: 400 });

  /* Read again, and fail closed: the profile's copy reads a database
     hiccup as the free plan, which let a paying account through. */
  let billing: Billing;
  try {
    billing = await readBilling(profile.id);
  } catch (error) {
    console.error("billing checkout: billing read failed", error);
    return NextResponse.json({ error: "billing_unavailable" }, { status: 503 });
  }
  if (billing.plan !== "free" && billing.stripeSubscriptionId) {
    return NextResponse.json({ error: "change_tier" }, { status: 409 });
  }

  const rate = await checkRateLimit(`billing:checkout:${profile.id}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const origin = new URL(request.url).origin;
  try {
    const stripe = getStripe();
    const customer = await ensureStripeCustomer({
      id: profile.id,
      email: profile.email,
      displayName: profile.displayName,
      stripeCustomerId: billing.stripeCustomerId,
    });

    /* Paid already, and our database has not heard yet: record it and send
       the account to its tier changer instead of opening a second plan. */
    const live = await liveSubscriptionOf(customer);
    if (live) {
      await syncSubscription(live, profile.id);
      return NextResponse.json({ error: "change_tier" }, { status: 409 });
    }
    // Only the Checkout opened now can be paid, not one left in another tab.
    await expireOpenCheckouts(customer);

    const price = await ensurePriceId(tier);
    const metadata = { clerk_user_id: profile.id, plan: "pro", credits: String(tier.credits) };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer,
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: true,
      billing_address_collection: "auto",
      client_reference_id: profile.id,
      metadata,
      subscription_data: { metadata },
      // Through our return route first, so the plan is applied before any
      // part of /account (its sidebar included) is rendered.
      success_url: `${origin}/api/billing/return?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pricing?checkout=cancelled`,
    });
    if (!session.url) throw new Error("checkout session without url");
    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("billing checkout failed", error);
    return NextResponse.json({ error: "checkout_failed" }, { status: 502 });
  }
}
