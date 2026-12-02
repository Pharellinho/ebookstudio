import "server-only";
import { cache } from "react";
import { getStripe, tierOfPrice, type Stripe } from "@/lib/billing/stripe";
import { tierFor } from "@/lib/billing/plans";

/**
 * What only Stripe knows, for the Settings page: the card on file, the next
 * charge, an unpaid invoice, a pending upgrade and the latest invoices.
 *
 * Every call is short (4 s, no retry) and settled on its own, so a slow or
 * failing Stripe blanks one block of the page and never the page. Only
 * plain objects leave this file: SDK responses carry their HTTP headers and
 * must not be handed to client components.
 */

export type CardInfo =
  | { kind: "card"; brand: string; last4: string; expMonth: number; expYear: number; wallet: string | null }
  | { kind: "other"; type: string };

export type InvoiceRow = {
  id: string;
  number: string | null;
  /** ISO date the invoice was issued. */
  date: string;
  amount: number;
  currency: string;
  status: "paid" | "open" | "uncollectible";
  kind: "first" | "renewal" | "upgrade" | "other";
  credits: number | null;
  hostedUrl: string | null;
  pdfUrl: string | null;
};

export type BillingDetails = {
  card: CardInfo | null | "error";
  nextCharge: { amount: number; currency: string; date: string | null } | null | "error";
  openInvoice: { url: string; amount: number; currency: string } | null;
  pendingUpgradeUrl: string | null;
  invoices: { items: InvoiceRow[]; hasMore: boolean } | "error";
};

export type BillingDetailsResult = { ok: true; details: BillingDetails } | { ok: false; reason: "stripe_error" };

const REQUEST: Stripe.RequestOptions = { timeout: 4000, maxNetworkRetries: 0 };
const SHOWN_INVOICES = 6;

function logError(error: unknown) {
  const err = error as { code?: string; type?: string } | null;
  console.error("billing details:", err?.code ?? err?.type ?? "unknown");
}

const BRANDS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  jcb: "JCB",
  diners: "Diners Club",
  unionpay: "UnionPay",
  cartes_bancaires: "Cartes Bancaires",
};

function capitalise(value: string): string {
  const words = value.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function cardOf(method: string | Stripe.PaymentMethod | null | undefined): CardInfo | null {
  if (!method || typeof method === "string") return null;
  const card = method.card;
  if (card) {
    const raw = card.display_brand ?? card.brand ?? "card";
    return {
      kind: "card",
      brand: BRANDS[card.brand] ?? BRANDS[raw] ?? capitalise(raw),
      last4: card.last4,
      expMonth: card.exp_month,
      expYear: card.exp_year,
      wallet: card.wallet?.type ?? null,
    };
  }
  if (method.type === "link") return { kind: "other", type: "Link" };
  if (method.type === "us_bank_account" || method.type === "sepa_debit" || method.type === "bacs_debit") {
    return { kind: "other", type: "Bank account" };
  }
  return { kind: "other", type: capitalise(method.type) };
}

function kindOf(reason: Stripe.Invoice.BillingReason | null): InvoiceRow["kind"] {
  if (reason === "subscription_create") return "first";
  if (reason === "subscription_cycle") return "renewal";
  if (reason === "subscription_update") return "upgrade";
  return "other";
}

/** The tier an invoice pays for, read from its largest line's price. */
function creditsOfInvoice(invoice: Stripe.Invoice, prices: Map<string, number | null>): number | null {
  const line = [...invoice.lines.data].sort((a, b) => b.amount - a.amount)[0];
  const price = line?.pricing?.price_details?.price;
  if (!price) return null;
  if (typeof price !== "string") return tierOfPrice(price)?.credits ?? null;
  return prices.get(price) ?? null;
}

/** Price ids → tier credits, one short read per distinct price. */
async function tiersOfPriceIds(stripe: Stripe, invoices: Stripe.Invoice[]): Promise<Map<string, number | null>> {
  const ids = new Set<string>();
  for (const invoice of invoices) {
    for (const line of invoice.lines.data) {
      const price = line.pricing?.price_details?.price;
      if (typeof price === "string") ids.add(price);
    }
  }
  const map = new Map<string, number | null>();
  await Promise.all(
    [...ids].map(async (id) => {
      try {
        const price = await stripe.prices.retrieve(id, {}, REQUEST);
        map.set(id, tierOfPrice(price)?.credits ?? tierFor(Number(price.metadata?.credits))?.credits ?? null);
      } catch {
        map.set(id, null);
      }
    }),
  );
  return map;
}

async function load(
  customerId: string,
  subscriptionId: string | null,
  status: string | null,
  cancelling: boolean,
): Promise<BillingDetailsResult> {
  let stripe: Stripe;
  try {
    stripe = getStripe();
  } catch (error) {
    logError(error);
    return { ok: false, reason: "stripe_error" };
  }

  const subscriptionCall = subscriptionId
    ? stripe.subscriptions.retrieve(subscriptionId, { expand: ["default_payment_method", "latest_invoice"] }, REQUEST)
    : Promise.resolve(null);
  const previewCall = subscriptionCall.then((subscription) => {
    const live = subscription?.status ?? status;
    if (!subscriptionId || cancelling || subscription?.cancel_at_period_end || subscription?.cancel_at) return null;
    if (live !== "active" && live !== "trialing") return null;
    return stripe.invoices.createPreview({ subscription: subscriptionId }, REQUEST);
  });

  const [subResult, customerResult, invoicesResult, previewResult] = await Promise.allSettled([
    subscriptionCall,
    stripe.customers.retrieve(customerId, { expand: ["invoice_settings.default_payment_method"] }, REQUEST),
    stripe.invoices.list({ customer: customerId, limit: 12 }, REQUEST),
    previewCall,
  ]);

  const settled = [subResult, customerResult, invoicesResult, previewResult];
  for (const result of settled) if (result.status === "rejected") logError(result.reason);
  if (settled.every((result) => result.status === "rejected")) return { ok: false, reason: "stripe_error" };

  const subscription = subResult.status === "fulfilled" ? subResult.value : null;
  const customer =
    customerResult.status === "fulfilled" && !("deleted" in customerResult.value && customerResult.value.deleted)
      ? (customerResult.value as Stripe.Customer)
      : null;

  /* Card: the subscription's own method first (Checkout sets it), then the
     customer's default (the portal may update that one instead). */
  let card: BillingDetails["card"];
  const fromSubscription = cardOf(subscription?.default_payment_method);
  const fromCustomer = cardOf(customer?.invoice_settings?.default_payment_method);
  if (fromSubscription || fromCustomer) card = fromSubscription ?? fromCustomer;
  else if ((subscriptionId && subResult.status === "rejected") || customerResult.status === "rejected") card = "error";
  else if (customer?.default_source) card = { kind: "other", type: "Card" };
  else card = null;

  const latest =
    subscription?.latest_invoice && typeof subscription.latest_invoice !== "string" ? subscription.latest_invoice : null;
  const pendingUpgradeUrl = subscription?.pending_update ? (latest?.hosted_invoice_url ?? null) : null;

  const listed = invoicesResult.status === "fulfilled" ? invoicesResult.value.data : null;
  let openInvoice: BillingDetails["openInvoice"] = null;
  if (latest?.status === "open" && latest.hosted_invoice_url && !subscription?.pending_update) {
    openInvoice = { url: latest.hosted_invoice_url, amount: latest.amount_due, currency: latest.currency };
  } else {
    const open = listed?.find((invoice) => invoice.status === "open" && invoice.hosted_invoice_url);
    if (open?.hosted_invoice_url) {
      openInvoice = { url: open.hosted_invoice_url, amount: open.amount_due, currency: open.currency };
    }
  }

  let nextCharge: BillingDetails["nextCharge"] = null;
  if (previewResult.status === "fulfilled" && previewResult.value) {
    const preview = previewResult.value;
    const periodEnd = subscription?.items.data[0]?.current_period_end ?? preview.period_end ?? null;
    nextCharge = {
      amount: preview.amount_due,
      currency: preview.currency,
      date: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    };
  } else if (previewResult.status === "rejected") {
    nextCharge = "error";
  }

  let invoices: BillingDetails["invoices"] = "error";
  if (listed) {
    const kept = listed.filter(
      (invoice) =>
        invoice.status !== "draft" && invoice.status !== "void" && (invoice.total ?? 0) !== 0 && Boolean(invoice.id),
    );
    const shown = kept.slice(0, SHOWN_INVOICES);
    const prices = await tiersOfPriceIds(stripe, shown);
    invoices = {
      hasMore: kept.length > SHOWN_INVOICES || invoicesResult.status === "fulfilled" && invoicesResult.value.has_more,
      items: shown.map((invoice) => ({
        id: invoice.id as string,
        number: invoice.number ?? null,
        date: new Date(invoice.created * 1000).toISOString(),
        amount: invoice.status === "paid" ? invoice.amount_paid : invoice.amount_due,
        currency: invoice.currency,
        status: invoice.status === "paid" ? "paid" : invoice.status === "open" ? "open" : "uncollectible",
        kind: kindOf(invoice.billing_reason),
        credits: creditsOfInvoice(invoice, prices),
        hostedUrl: invoice.hosted_invoice_url ?? null,
        pdfUrl: invoice.invoice_pdf ?? null,
      })),
    };
  }

  return { ok: true, details: { card, nextCharge, openInvoice, pendingUpgradeUrl, invoices } };
}

/**
 * Stripe's side of the billing, read once per request (React cache, keyed
 * on primitives) however many Suspense blocks of the page ask for it.
 * Never rejects.
 */
export const loadBillingDetails = cache(
  async (
    customerId: string,
    subscriptionId: string | null,
    status: string | null,
    cancelling: boolean,
  ): Promise<BillingDetailsResult> => {
    try {
      return await load(customerId, subscriptionId, status, cancelling);
    } catch (error) {
      logError(error);
      return { ok: false, reason: "stripe_error" };
    }
  },
);
