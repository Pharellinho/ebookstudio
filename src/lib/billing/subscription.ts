import "server-only";
import type Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { isPlanId, tierFor, type CreditTier, type PlanId } from "@/lib/billing/plans";
import { getStripe, tierOfPriceId, tierOfSubscription } from "@/lib/billing/stripe";
import { adjustCredits, creditsBoughtByInvoice, creditsTakenForCharge, setCredits } from "@/lib/billing/credits";
import { findOrderByPaymentIntent, markRefunded } from "@/lib/print/orders";
import type { PrintOrderRow } from "@/lib/print/types";

/**
 * What the app knows about an account's subscription and credits. Written
 * from Stripe only (the webhook, the checkout return, a tier change made
 * through our own route), never from the client.
 */
export type Billing = {
  plan: PlanId;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  subscriptionStatus: string | null;
  /** ISO date the current period ends: the renewal, or the end of access. */
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Credits granted per paid cycle by the current tier; null on free. */
  creditsTier: number | null;
  creditsBalance: number;
  freeBookUsed: boolean;
};

export const FREE_BILLING: Billing = {
  plan: "free",
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  subscriptionStatus: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  creditsTier: null,
  creditsBalance: 0,
  freeBookUsed: false,
};

const BILLING_COLUMNS =
  "plan, stripe_customer_id, stripe_subscription_id, subscription_status, current_period_end, cancel_at_period_end, credits_tier, credits_balance, free_book_used";

/* Statuses that keep the doors open. `past_due` stays Pro while Stripe
   retries the card; the account page says the payment failed, and the
   new cycle's credits only arrive once it is paid. */
const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due"]);

/** The metadata `kind` the print checkout writes on its session and PaymentIntent. */
const PRINT_ORDER_KIND = "print_order";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

function admin(): Admin {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

let warnedMissingColumns = false;

function rowToBilling(row: Record<string, unknown> | null): Billing {
  if (!row) return FREE_BILLING;
  return {
    plan: isPlanId(row.plan) ? row.plan : "free",
    stripeCustomerId: typeof row.stripe_customer_id === "string" ? row.stripe_customer_id : null,
    stripeSubscriptionId: typeof row.stripe_subscription_id === "string" ? row.stripe_subscription_id : null,
    subscriptionStatus: typeof row.subscription_status === "string" ? row.subscription_status : null,
    currentPeriodEnd: typeof row.current_period_end === "string" ? row.current_period_end : null,
    cancelAtPeriodEnd: row.cancel_at_period_end === true,
    creditsTier: typeof row.credits_tier === "number" ? row.credits_tier : null,
    creditsBalance: typeof row.credits_balance === "number" ? row.credits_balance : 0,
    freeBookUsed: row.free_book_used === true,
  };
}

/**
 * The billing state of a profile. Before migrations 0014/0016 are applied
 * the columns do not exist; that reads as the free plan, with one warning
 * in the log, rather than breaking every signed-in page.
 */
export async function loadBilling(userId: string): Promise<Billing> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return FREE_BILLING;
  const { data, error } = await supabase.from("profiles").select(BILLING_COLUMNS).eq("id", userId).maybeSingle();
  if (error) {
    if (!warnedMissingColumns) {
      warnedMissingColumns = true;
      console.error("loadBilling failed (migrations 0014 and 0016 applied?)", error.message);
    }
    return FREE_BILLING;
  }
  return rowToBilling(data as Record<string, unknown> | null);
}

/**
 * Same read as loadBilling, but a failed read throws instead of passing for
 * the free plan. For decisions that move money: checkout used to read a
 * database hiccup as "free" and let a paying account open a second plan.
 */
export async function readBilling(userId: string): Promise<Billing> {
  const { data, error } = await admin().from("profiles").select(BILLING_COLUMNS).eq("id", userId).maybeSingle();
  if (error) throw new Error(`readBilling: ${error.message}`);
  return rowToBilling(data as Record<string, unknown> | null);
}

/**
 * A subscription of this customer that is still being paid for, as Stripe
 * sees it right now. Our own `plan` column can lag behind (webhook not in
 * yet, return sync failed), so checkout asks Stripe before opening another.
 */
export async function liveSubscriptionOf(customerId: string): Promise<Stripe.Subscription | null> {
  const { data } = await getStripe().subscriptions.list({ customer: customerId, limit: 20 });
  return data.find((subscription) => ACTIVE_STATUSES.has(subscription.status)) ?? null;
}

/**
 * Expires this customer's Checkout pages that are still open, so only the
 * newest one can be paid. Two tabs on /upgrade used to hold two valid
 * Checkouts, and paying both started two subscriptions on one account. A
 * page Stripe refuses to expire (a payment already under way) is left alone.
 *
 * Only subscription Checkouts: the same customer can have a printed copy's
 * Checkout open in another tab, and opening /upgrade must not kill it.
 */
export async function expireOpenCheckouts(customerId: string): Promise<void> {
  const stripe = getStripe();
  const { data } = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 20 });
  const subscriptionCheckouts = data.filter(
    (session) => session.mode === "subscription" && session.metadata?.kind !== PRINT_ORDER_KIND,
  );
  await Promise.all(
    subscriptionCheckouts.map((session) =>
      stripe.checkout.sessions.expire(session.id).catch((error) => {
        console.error("could not expire checkout session", session.id, error);
      }),
    ),
  );
}

/**
 * An account deleted in Clerk: every subscription still running on its
 * Stripe customer is cancelled now. Once the Clerk user is gone nobody can
 * sign in to reach Manage billing, so leaving it would bill a person who
 * has no way left to stop it. Nothing is refunded here: the period already
 * paid is a support decision. Safe to run twice (a cancelled subscription
 * is no longer listed). Returns how many were cancelled.
 */
export async function cancelBillingOfDeletedAccount(userId: string): Promise<number> {
  const billing = await readBilling(userId);
  if (!billing.stripeCustomerId) return 0;
  const stripe = getStripe();
  const { data } = await stripe.subscriptions.list({ customer: billing.stripeCustomerId, limit: 20 });
  let cancelled = 0;
  for (const subscription of data) {
    if (subscription.status === "canceled" || subscription.status === "incomplete_expired") continue;
    const ended = await stripe.subscriptions.cancel(subscription.id, undefined, {
      idempotencyKey: `account-deleted-${subscription.id}`,
    });
    await syncSubscription(ended, userId);
    cancelled += 1;
  }
  return cancelled;
}

/** The Stripe customer of a profile, created on first need and remembered. */
export async function ensureStripeCustomer(profile: {
  id: string;
  email: string;
  displayName: string | null;
  stripeCustomerId: string | null;
}): Promise<string> {
  if (profile.stripeCustomerId) return profile.stripeCustomerId;
  const stripe = getStripe();
  const customer = await stripe.customers.create(
    {
      email: profile.email,
      name: profile.displayName ?? undefined,
      metadata: { clerk_user_id: profile.id },
    },
    { idempotencyKey: `customer-${profile.id}` },
  );
  const { error } = await admin()
    .from("profiles")
    .update({ stripe_customer_id: customer.id, updated_at: new Date().toISOString() })
    .eq("id", profile.id);
  if (error) throw new Error(error.message);
  return customer.id;
}

function customerIdOf(subscription: Stripe.Subscription): string {
  return typeof subscription.customer === "string" ? subscription.customer : subscription.customer.id;
}

async function profileIdForCustomer(customerId: string | null | undefined): Promise<string | null> {
  if (!customerId) return null;
  const { data } = await admin()
    .from("profiles")
    .select("id")
    .eq("stripe_customer_id", customerId)
    .maybeSingle();
  return data?.id ?? null;
}

async function profileIdFor(subscription: Stripe.Subscription): Promise<string | null> {
  const fromMeta = subscription.metadata?.clerk_user_id;
  if (fromMeta) return fromMeta;
  return profileIdForCustomer(customerIdOf(subscription));
}

/**
 * Writes a subscription's current state onto its profile. Called with the
 * subscription as Stripe holds it now, so events arriving out of order do
 * no harm: the latest write always reflects the latest truth. Credits are
 * not granted here — only a paid invoice grants credits.
 */
export async function syncSubscription(subscription: Stripe.Subscription, knownUserId?: string): Promise<void> {
  const userId = knownUserId ?? (await profileIdFor(subscription));
  if (!userId) {
    console.error("syncSubscription: no profile for customer", customerIdOf(subscription));
    return;
  }

  const current = await loadBilling(userId);
  const paid = ACTIVE_STATUSES.has(subscription.status);
  /* An old subscription ending must not wipe a newer one that replaced it. */
  if (!paid && current.stripeSubscriptionId && current.stripeSubscriptionId !== subscription.id) return;

  const tier = paid ? tierOfSubscription(subscription) : null;
  const periodEnd = subscription.items.data[0]?.current_period_end;

  const { error } = await admin()
    .from("profiles")
    .update({
      plan: paid ? "pro" : "free",
      credits_tier: tier?.credits ?? null,
      stripe_customer_id: customerIdOf(subscription),
      stripe_subscription_id: subscription.id,
      subscription_status: subscription.status,
      current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      // An end date set with cancel_at is a cancellation too.
      cancel_at_period_end: subscription.cancel_at_period_end || Boolean(subscription.cancel_at),
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (error) throw new Error(error.message);

  /* The plan is over (cancelled at the end of its period, or unpaid for
     good): unused credits go with it. */
  if (subscription.status === "canceled" || subscription.status === "incomplete_expired" || subscription.status === "unpaid") {
    await setCredits({ userId, balance: 0, op: `sub_end:${subscription.id}:${subscription.status}`, reason: "subscription_ended" });
  }
}

function subscriptionIdOfInvoice(invoice: Stripe.Invoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription;
  if (!sub) return null;
  return typeof sub === "string" ? sub : sub.id;
}

async function profileIdForInvoice(invoice: Stripe.Invoice): Promise<string | null> {
  const fromMeta = invoice.parent?.subscription_details?.metadata?.clerk_user_id;
  if (fromMeta) return fromMeta;
  const customer = typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  return profileIdForCustomer(customer);
}

/**
 * The full-period line of an invoice: the tier it pays for and the end of
 * that period. Null when the invoice only carries prorations.
 */
async function periodLineOfInvoice(invoice: Stripe.Invoice): Promise<{ tier: CreditTier; periodEnd: number } | null> {
  for (const line of invoice.lines.data) {
    const details = line.parent?.subscription_item_details;
    if (!details || details.proration) continue;
    const price = line.pricing?.price_details?.price;
    const priceId = typeof price === "string" ? price : price?.id;
    if (!priceId) continue;
    const tier = await tierOfPriceId(priceId);
    if (tier) return { tier, periodEnd: line.period.end };
  }
  return null;
}

/**
 * Whether an invoice pays the subscription's CURRENT period. An older
 * period's invoice paid late (after a card update, say) must not reset a
 * balance that already belongs to the next period.
 */
async function paysCurrentPeriod(invoice: Stripe.Invoice, periodEnd: number): Promise<boolean> {
  const subscriptionId = subscriptionIdOfInvoice(invoice);
  if (!subscriptionId) return true;
  const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
  const currentEnd = subscription.items.data[0]?.current_period_end;
  return !currentEnd || periodEnd >= currentEnd;
}

/**
 * The credits a mid-period tier change bought, read from the invoice Stripe
 * actually charged. Each proration line is a share of one tier's monthly
 * price (positive for the new tier, negative for the unused part of the old
 * one); the same share of that tier's credits is added or taken away. Money
 * and credits therefore move together, whatever was read before the change:
 * two upgrades racing each other, or a change that lowers the price, can
 * never add credits that were not paid for. Never negative.
 */
async function prorationCreditsOfInvoice(invoice: Stripe.Invoice): Promise<number> {
  if ((invoice.total ?? 0) <= 0) return 0;
  let credits = 0;
  for (const line of invoice.lines.data) {
    const details = line.parent?.subscription_item_details;
    if (!details?.proration) continue;
    const price = line.pricing?.price_details?.price;
    const priceId = typeof price === "string" ? price : price?.id;
    if (!priceId) continue;
    const tier = await tierOfPriceId(priceId);
    if (!tier || tier.price <= 0) continue;
    credits += (tier.credits * line.amount) / (tier.price * 100);
  }
  return Math.max(0, Math.round(credits));
}

/**
 * Credits an upgrade adds for the rest of the period, on the same clock as
 * Stripe's prorated charge: the credit difference times the share of the
 * period still to come.
 */
export function upgradeCreditsFor(input: {
  from: number;
  to: number;
  periodStart: number;
  periodEnd: number;
  now: number;
}): number {
  const length = input.periodEnd - input.periodStart;
  if (length <= 0 || input.to <= input.from) return 0;
  const left = Math.min(Math.max((input.periodEnd - input.now) / length, 0), 1);
  return Math.round((input.to - input.from) * left);
}

/**
 * A paid invoice.
 * - A full period (first payment, renewal) RESETS the balance to that tier:
 *   unused credits of the previous period expire. Only the current period's
 *   invoice does it.
 * - An upgrade within the period ADDS the prorated credits written on the
 *   invoice when the upgrade was made.
 * The op key is the invoice id, so the webhook, the checkout return and the
 * upgrade route can all call this and the credits still move once.
 */
export async function grantForPaidInvoice(invoice: Stripe.Invoice, knownUserId?: string): Promise<number> {
  if (invoice.status !== "paid" || !invoice.id) return 0;
  const userId = knownUserId ?? (await profileIdForInvoice(invoice));
  if (!userId) {
    console.error("grantForPaidInvoice: no profile for invoice", invoice.id);
    return 0;
  }

  if (invoice.billing_reason === "subscription_update") {
    const grant = await prorationCreditsOfInvoice(invoice);
    if (grant <= 0) return 0;
    await adjustCredits({
      userId,
      amount: grant,
      op: `upgrade:${invoice.id}`,
      reason: "tier_upgrade",
      meta: { invoice: invoice.id, total: invoice.total },
    });
    return grant;
  }

  const line = await periodLineOfInvoice(invoice);
  if (!line) return 0;
  if (!(await paysCurrentPeriod(invoice, line.periodEnd))) return 0;
  await setCredits({
    userId,
    balance: line.tier.credits,
    op: `invoice:${invoice.id}`,
    reason: invoice.billing_reason === "subscription_cycle" ? "cycle_renewal" : "first_cycle",
    meta: { invoice: invoice.id, tier: line.tier.credits, subscription: subscriptionIdOfInvoice(invoice) },
  });
  return line.tier.credits;
}

/**
 * A renewal that could not be charged: the new period starts with nothing
 * until it is paid. Read again first: an event that arrives after the
 * invoice was finally paid must not wipe the credits it bought.
 */
export async function zeroForFailedRenewal(eventInvoice: Stripe.Invoice): Promise<void> {
  if (eventInvoice.billing_reason !== "subscription_cycle" || !eventInvoice.id) return;
  const invoice = await getStripe().invoices.retrieve(eventInvoice.id);
  if (invoice.status === "paid" || invoice.status === "void") return;
  const line = await periodLineOfInvoice(invoice);
  if (line && !(await paysCurrentPeriod(invoice, line.periodEnd))) return;
  const userId = await profileIdForInvoice(invoice);
  if (!userId) return;
  await setCredits({ userId, balance: 0, op: `unpaid:${invoice.id}`, reason: "renewal_unpaid", meta: { invoice: invoice.id } });
}

/**
 * Whether a charge paid for a printed copy rather than credits, and the
 * order it paid when we can find it. The PaymentIntent of a print Checkout
 * carries `kind: "print_order"`, which Stripe copies onto its charge; the
 * print_orders row is asked too, so a charge whose metadata was lost (or
 * edited in the dashboard) is still recognised. A database error throws: the
 * webhook then answers 500 and Stripe retries, rather than this payment
 * being mistaken for a subscription and taking credits away.
 */
async function printOrderOfCharge(charge: Stripe.Charge): Promise<{ isPrint: boolean; order: PrintOrderRow | null }> {
  const paymentIntent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  const order = paymentIntent ? await findOrderByPaymentIntent(paymentIntent) : null;
  return { isPrint: Boolean(order) || charge.metadata?.kind === PRINT_ORDER_KIND, order };
}

/**
 * A payment refunded in full: the credits it bought are taken back (down to
 * zero, never below). A partial refund is a goodwill gesture and leaves the
 * balance alone.
 *
 * A printed copy's payment bought no credits: its refund never touches the
 * balance. Refunded in full (by our automatic refund, or by hand in the
 * Stripe dashboard), its order is marked refunded so nothing is sent to the
 * printer afterwards. A plain database write: the emails belong to the print
 * flow (src/lib/print/process.ts), which sends its own when it refunds.
 */
export async function removeCreditsForRefund(charge: Stripe.Charge): Promise<void> {
  const refunded = charge.amount_refunded ?? 0;
  if (!charge.id || refunded <= 0 || !charge.amount) return;

  const print = await printOrderOfCharge(charge);
  if (print.isPrint) {
    const fully = charge.refunded === true || refunded >= charge.amount;
    /* A shipped copy refunded by hand (a lost or damaged parcel, a
       goodwill gesture) keeps its shipped status and tracking: only an
       order that has not shipped becomes "refunded", which also stops its
       printer job (see the Stripe webhook). */
    const shipped = print.order?.status === "shipped" || print.order?.status === "delivered";
    if (fully && print.order && print.order.status !== "refunded" && !shipped) {
      await markRefunded(print.order.id, "refunded_in_stripe");
    }
    return;
  }
  const customer = typeof charge.customer === "string" ? charge.customer : charge.customer?.id;
  const userId = await profileIdForCustomer(customer);
  if (!userId) return;
  // One row per refunded total: a second partial refund is a new event.
  const op = `chargeback:${charge.id}:${refunded}`;

  /* What this payment bought, read from the ledger row of the invoice it
     paid (an upgrade's added credits, or a cycle's allowance), times the
     refunded share of the payment. */
  const invoiceId = await invoiceOfCharge(charge);
  const bought = invoiceId ? await creditsBoughtByInvoice(userId, invoiceId) : null;
  let target: number;
  if (bought !== null) {
    target = Math.round(bought * Math.min(refunded / charge.amount, 1));
  } else {
    // No ledger row for that invoice: fall back on the current tier's price.
    const tier = tierFor((await loadBilling(userId)).creditsTier);
    if (!tier) {
      await setCredits({ userId, balance: 0, op, reason: "payment_refunded", meta: { charge: charge.id, refunded, currency: charge.currency } });
      return;
    }
    target = Math.round(tier.credits * Math.min(refunded / (tier.price * 100), 1));
  }
  const amount = target - (await creditsTakenForCharge(userId, charge.id));
  if (amount <= 0) return;
  await adjustCredits({ userId, amount: -amount, op, reason: "payment_refunded", meta: { charge: charge.id, refunded, currency: charge.currency } });
}

/** The invoice a charge paid, through its PaymentIntent; null if none. */
async function invoiceOfCharge(charge: Stripe.Charge): Promise<string | null> {
  const paymentIntent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntent) return null;
  try {
    const payments = await getStripe().invoicePayments.list({
      payment: { type: "payment_intent", payment_intent: paymentIntent },
      limit: 1,
    });
    const invoice = payments.data[0]?.invoice;
    return typeof invoice === "string" ? invoice : invoice?.id ?? null;
  } catch (error) {
    console.error("refund: could not find the invoice of a charge", error);
    return null;
  }
}

/**
 * A disputed payment (chargeback): its credits are frozen at zero.
 *
 * A printed copy's payment bought no credits, so its dispute leaves the
 * balance alone; the order stays as it is (the book may already be printed
 * or on its way) and the dispute is answered by hand in Stripe.
 */
export async function zeroForDispute(dispute: Stripe.Dispute): Promise<void> {
  if (!dispute.id) return;
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
  if (!chargeId) return;
  const charge = await getStripe().charges.retrieve(chargeId);
  const print = await printOrderOfCharge(charge);
  if (print.isPrint) {
    console.warn("dispute on a printed copy: credits untouched, answer it in Stripe", {
      dispute: dispute.id,
      order: print.order?.id ?? null,
    });
    return;
  }
  const customer = typeof charge.customer === "string" ? charge.customer : charge.customer?.id;
  const userId = await profileIdForCustomer(customer);
  if (!userId) return;
  await setCredits({ userId, balance: 0, op: `chargeback:dispute:${dispute.id}`, reason: "payment_disputed" });
}

/**
 * The checkout return: the browser is back before the webhook, so the
 * session's subscription and first invoice are read from Stripe and applied
 * right away. Only the account that started the session may claim it.
 */
export async function syncCheckoutSession(sessionId: string, userId: string): Promise<boolean> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return false;
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["subscription", "invoice"] });
  const owner = session.client_reference_id ?? session.metadata?.clerk_user_id ?? null;
  if (owner !== userId) return false;
  const subscription = session.subscription;
  if (!subscription || typeof subscription === "string") return false;
  await syncSubscription(subscription, userId);
  const invoiceRef = session.invoice ?? subscription.latest_invoice;
  const invoiceId = typeof invoiceRef === "string" ? invoiceRef : invoiceRef?.id;
  if (invoiceId) await grantForPaidInvoice(await stripe.invoices.retrieve(invoiceId), userId);
  return true;
}
