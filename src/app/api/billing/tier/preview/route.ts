import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { tierFor } from "@/lib/billing/plans";
import { ensurePriceId, getStripe, stripeConfigured, tierOfSubscription, Stripe } from "@/lib/billing/stripe";
import { readBilling, upgradeCreditsFor, type Billing } from "@/lib/billing/subscription";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

const LIMIT = 30;
const WINDOW_MS = 60 * 60 * 1000;
/* Same margin as the upgrade itself (see ../route.ts). */
const RENEWAL_MARGIN_SECONDS = 2 * 60 * 60;

/**
 * POST { credits } → { amountDue, currency, added, daysLeft, renewsOn, nextAmount }
 *
 * What an upgrade to this tier would charge today, read from Stripe with the
 * same change /api/billing/tier makes (new price on the same item, prorated
 * and invoiced at once). Nothing is changed or charged. Refuses with the
 * same codes as the upgrade, so the dialog can explain before anyone pays.
 */
export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!stripeConfigured()) return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });

  let billing: Billing;
  try {
    billing = await readBilling(profile.id);
  } catch (error) {
    console.error("tier preview: billing read failed", error);
    return NextResponse.json({ error: "billing_unavailable" }, { status: 503 });
  }
  const subscriptionId = billing.stripeSubscriptionId;
  if (billing.plan !== "pro" || !subscriptionId) {
    return NextResponse.json({ error: "no_subscription" }, { status: 409 });
  }

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const target = tierFor(typeof payload === "object" && payload ? (payload as { credits?: unknown }).credits : null);
  if (!target) return NextResponse.json({ error: "invalid_tier" }, { status: 400 });

  const rate = await checkRateLimit(`billing:tier-preview:${profile.id}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  try {
    const stripe = getStripe();
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
    const current = tierOfSubscription(subscription);
    const item = subscription.items.data[0];
    if (!item || !current) return NextResponse.json({ error: "no_subscription" }, { status: 409 });
    if (target.credits <= current.credits) return NextResponse.json({ error: "downgrade_at_renewal" }, { status: 409 });
    if (subscription.cancel_at_period_end || subscription.cancel_at) {
      return NextResponse.json({ error: "subscription_cancelling" }, { status: 409 });
    }
    if (subscription.pending_update) {
      const pending = subscription.latest_invoice;
      const url = pending && typeof pending !== "string" ? pending.hosted_invoice_url ?? null : null;
      return NextResponse.json({ error: "upgrade_pending", url }, { status: 409 });
    }
    if (subscription.status === "past_due" || subscription.status === "unpaid") {
      return NextResponse.json({ error: "payment_overdue" }, { status: 409 });
    }
    const now = Math.floor(Date.now() / 1000);
    if (item.current_period_end - now < RENEWAL_MARGIN_SECONDS) {
      return NextResponse.json({ error: "renewal_in_progress" }, { status: 409 });
    }

    const price = await ensurePriceId(target);
    const preview = await stripe.invoices.createPreview({
      subscription: subscriptionId,
      subscription_details: {
        items: [{ id: item.id, price }],
        proration_behavior: "always_invoice",
        proration_date: now,
      },
    });

    return NextResponse.json({
      amountDue: preview.amount_due,
      currency: preview.currency,
      added: upgradeCreditsFor({
        from: current.credits,
        to: target.credits,
        periodStart: item.current_period_start,
        periodEnd: item.current_period_end,
        now,
      }),
      daysLeft: Math.max(0, Math.ceil((item.current_period_end - now) / 86_400)),
      renewsOn: billing.currentPeriodEnd ?? new Date(item.current_period_end * 1000).toISOString(),
      nextAmount: target.price * 100,
    });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeError) {
      console.error("tier preview failed:", error.code ?? error.type);
    } else {
      console.error("tier preview failed", error);
    }
    return NextResponse.json({ error: "preview_unavailable" }, { status: 502 });
  }
}
