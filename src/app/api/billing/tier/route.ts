import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { tierFor } from "@/lib/billing/plans";
import { ensurePriceId, getStripe, stripeConfigured, tierOfSubscription, Stripe } from "@/lib/billing/stripe";
import { grantForPaidInvoice, syncSubscription, upgradeCreditsFor } from "@/lib/billing/subscription";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

const LIMIT = 10;
const WINDOW_MS = 60 * 60 * 1000;
/* No upgrade this close to the renewal: its invoice is being drafted. */
const RENEWAL_MARGIN_SECONDS = 2 * 60 * 60;

/**
 * POST { credits } → { ok } | { ok: false, url } (card confirmation needed)
 *
 * Moves a paying account UP to a bigger credit tier, now.
 *
 * Money and credits follow the same clock. The billing date does not move:
 * Stripe charges the price difference for the days left in the current
 * period (proration), and the balance gains the credit difference for those
 * same days. Upgrading on day 1 of 30 adds almost the whole difference;
 * upgrading on day 29 costs and adds about a thirtieth of it. At the next
 * renewal the balance is reset to the new tier, as always. So climbing the
 * tiers one by one can never collect several full allowances in one month.
 *
 * Down is not offered here: a smaller tier would have to wait for the
 * renewal, and a price switched early would let an account pay a small
 * tier and then re-buy the difference again and again. To move down, the
 * account cancels at the end of its period and subscribes again.
 */
export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!stripeConfigured()) return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });

  const subscriptionId = profile.billing.stripeSubscriptionId;
  if (profile.billing.plan !== "pro" || !subscriptionId) {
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

  const rate = await checkRateLimit(`billing:tier:${profile.id}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const stripe = getStripe();
  let subscription: Stripe.Subscription;
  try {
    subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
  } catch (error) {
    console.error("tier change: subscription read failed", error);
    return NextResponse.json({ error: "tier_change_failed" }, { status: 502 });
  }
  const current = tierOfSubscription(subscription);
  const item = subscription.items.data[0];
  if (!item || !current) return NextResponse.json({ error: "no_subscription" }, { status: 409 });
  if (current.credits === target.credits) return NextResponse.json({ ok: true, direction: "same" });
  if (target.credits < current.credits) {
    return NextResponse.json({ error: "downgrade_at_renewal" }, { status: 409 });
  }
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

  /* Only on a settled period. A renewal paid later than this upgrade would
     reset the balance to the old tier and wipe the credits it adds, so:
     - a renewal due within two hours (Stripe drafts it about an hour
       ahead, then charges) is waited out;
     - the latest invoice, if it is a paid period, is applied to the ledger
       NOW (idempotent), so its reset can never land after this upgrade;
     - an upgrade left unpaid earlier (card not confirmed, change expired)
       is voided, so it neither blocks this one nor gets paid by mistake. */
  const now = Math.floor(Date.now() / 1000);
  if (item.current_period_end - now < RENEWAL_MARGIN_SECONDS) {
    return NextResponse.json({ error: "renewal_in_progress" }, { status: 409 });
  }
  let latest = subscription.latest_invoice;
  if (latest && typeof latest !== "string") {
    if (latest.billing_reason === "subscription_update" && latest.status !== "paid") {
      if (latest.status === "open" && latest.id) {
        try {
          await stripe.invoices.voidInvoice(latest.id);
        } catch (error) {
          console.error("tier change: could not void an abandoned upgrade", error);
          return NextResponse.json({ error: "tier_change_failed" }, { status: 502 });
        }
      }
      latest = null;
    } else if (latest.status !== "paid") {
      return NextResponse.json({ error: "renewal_in_progress" }, { status: 409 });
    } else if (latest.billing_reason !== "subscription_update") {
      try {
        await grantForPaidInvoice(latest, profile.id);
      } catch (error) {
        console.error("tier change: could not apply the latest renewal first", error);
        return NextResponse.json({ error: "tier_change_failed" }, { status: 503 });
      }
    }
  }

  /* An estimate for the reply only: the credits actually added are read
     from the invoice Stripe charges (see grantForPaidInvoice). */
  const estimate = upgradeCreditsFor({
    from: current.credits,
    to: target.credits,
    periodStart: item.current_period_start,
    periodEnd: item.current_period_end,
    now,
  });

  let updated: Stripe.Subscription;
  try {
    const price = await ensurePriceId(target);
    updated = await stripe.subscriptions.update(
      subscription.id,
      {
        items: [{ id: item.id, price }],
        proration_behavior: "always_invoice",
        /* A card that needs confirming (3-D Secure) leaves the change pending
           instead of failing it; the price only switches once paid. */
        payment_behavior: "pending_if_incomplete",
        expand: ["latest_invoice"],
      },
      /* One change per starting point: two requests that read the same
         current price and latest invoice (two tabs, a double click) carry
         the same key, so Stripe answers both with one change instead of
         stacking two computed from a stale read. A new attempt after an
         abandoned one starts from a different latest invoice: new key. */
      {
        idempotencyKey: `tier:${subscription.id}:${item.price.id}:${item.current_period_start}:${
          typeof subscription.latest_invoice === "string"
            ? subscription.latest_invoice
            : subscription.latest_invoice?.id ?? "none"
        }`,
      },
    );
  } catch (error) {
    if (error instanceof Stripe.errors.StripeCardError) {
      return NextResponse.json({ error: "payment_failed" }, { status: 402 });
    }
    if (error instanceof Stripe.errors.StripeIdempotencyError) {
      return NextResponse.json({ error: "upgrade_pending" }, { status: 409 });
    }
    console.error("tier change failed", error);
    return NextResponse.json({ error: "tier_change_failed" }, { status: 502 });
  }

  /* From here the change exists in Stripe: whatever fails below is ours to
     fix, never a "nothing was charged" for the customer. */
  const invoiceRef = updated.latest_invoice;
  const invoiceId = typeof invoiceRef === "string" ? invoiceRef : invoiceRef?.id;
  let invoice: Stripe.Invoice | null = null;
  try {
    invoice = invoiceId ? await stripe.invoices.retrieve(invoiceId) : null;
  } catch (error) {
    console.error("tier change: invoice read failed", error);
  }
  if (invoice && invoice.status !== "paid") {
    // Waiting on the card: Stripe's page asks for the confirmation.
    return NextResponse.json({ ok: false, error: "requires_action", url: invoice.hosted_invoice_url ?? null }, { status: 402 });
  }
  try {
    await syncSubscription(updated, profile.id);
    const added = invoice ? await grantForPaidInvoice(invoice, profile.id) : 0;
    return NextResponse.json({ ok: true, direction: "up", added });
  } catch (error) {
    // Paid; the invoice.paid webhook applies the same credits (same op key).
    console.error("tier change: post-payment sync failed", error);
    return NextResponse.json({ ok: true, direction: "up", added: estimate, syncing: true });
  }
}
