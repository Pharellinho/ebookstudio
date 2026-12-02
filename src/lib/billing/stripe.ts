import "server-only";
import Stripe from "stripe";
import {
  CREDIT_TIERS,
  priceKeyForTier,
  tierFor,
  tierFromPriceKey,
  type CreditTier,
  type PriceKey,
} from "@/lib/billing/plans";

/**
 * The Stripe client and the catalogue.
 *
 * One product, "EbookStudio Pro", with one monthly price per credit tier.
 * Prices are created by this code the first time they are needed, found by
 * lookup key afterwards, so the Dashboard needs no manual setup and test
 * mode and live mode end up with the same catalogue.
 */

let client: Stripe | null = null;

export function stripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("stripe_not_configured");
  client ??= new Stripe(key, { appInfo: { name: "EbookStudio", url: "https://www.ebookstudioai.com" } });
  return client;
}

const PRODUCT_ID = "ebookstudio_pro";
const PRODUCT_NAME = "EbookStudio Pro";

const priceIds = new Map<PriceKey, string>();
const tiersByPriceId = new Map<string, CreditTier | null>();

async function ensureProduct(stripe: Stripe): Promise<string> {
  try {
    const product = await stripe.products.retrieve(PRODUCT_ID);
    return product.id;
  } catch (error) {
    if (!(error instanceof Stripe.errors.StripeError) || error.code !== "resource_missing") throw error;
  }
  const product = await stripe.products.create(
    { id: PRODUCT_ID, name: PRODUCT_NAME, metadata: { plan: "pro" } },
    { idempotencyKey: `product-${PRODUCT_ID}` },
  );
  return product.id;
}

/** The Stripe id of a tier's monthly price, found by lookup key or created once. */
export async function ensurePriceId(tier: CreditTier): Promise<string> {
  const key = priceKeyForTier(tier);
  const cached = priceIds.get(key);
  if (cached) return cached;

  const stripe = getStripe();
  const found = await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 });
  let id = found.data[0]?.id ?? null;
  if (!id) {
    const product = await ensureProduct(stripe);
    const price = await stripe.prices.create(
      {
        product,
        currency: "usd",
        unit_amount: tier.price * 100,
        recurring: { interval: "month" },
        lookup_key: key,
        transfer_lookup_key: true,
        nickname: `Pro · ${tier.credits} credits`,
        metadata: { plan: "pro", credits: String(tier.credits) },
      },
      { idempotencyKey: `price-${key}-v1` },
    );
    id = price.id;
  }
  priceIds.set(key, id);
  tiersByPriceId.set(id, tier);
  return id;
}

/** The credit tier a Stripe price sells, from its lookup key or metadata. */
export function tierOfPrice(price: Stripe.Price | null | undefined): CreditTier | null {
  if (!price) return null;
  return tierFromPriceKey(price.lookup_key) ?? tierFor(Number(price.metadata?.credits));
}

/** Same, from a bare price id (invoice lines carry ids, not prices). */
export async function tierOfPriceId(priceId: string): Promise<CreditTier | null> {
  if (tiersByPriceId.has(priceId)) return tiersByPriceId.get(priceId) ?? null;
  const price = await getStripe().prices.retrieve(priceId);
  const tier = tierOfPrice(price);
  tiersByPriceId.set(priceId, tier);
  return tier;
}

/** Which tier a subscription is on, read from its first item's price. */
export function tierOfSubscription(subscription: Stripe.Subscription): CreditTier | null {
  return (
    tierOfPrice(subscription.items.data[0]?.price) ??
    tierFor(Number(subscription.metadata?.credits)) ??
    null
  );
}

let portalConfigurationId: string | null = null;
const PORTAL_CONFIG_TAG = "ebookstudio-portal-v1";

/**
 * The billing portal's settings, created once by code: invoices, card and
 * cancellation at the end of the period, and NO plan switching (a tier
 * change made there would skip the credits rule of /api/billing/tier).
 */
export async function ensurePortalConfiguration(): Promise<string> {
  if (portalConfigurationId) return portalConfigurationId;
  const stripe = getStripe();
  const existing = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const found = existing.data.find((config) => config.metadata?.app === PORTAL_CONFIG_TAG);
  if (found) {
    portalConfigurationId = found.id;
    return found.id;
  }
  const created = await stripe.billingPortal.configurations.create(
    {
      business_profile: { headline: "EbookStudio billing" },
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        customer_update: { enabled: true, allowed_updates: ["email", "address", "tax_id"] },
        subscription_cancel: { enabled: true, mode: "at_period_end" },
        subscription_update: { enabled: false },
      },
      metadata: { app: PORTAL_CONFIG_TAG },
    },
    { idempotencyKey: PORTAL_CONFIG_TAG },
  );
  portalConfigurationId = created.id;
  return created.id;
}

/** Every tier, in order, for listing on screens. */
export const ALL_TIERS = CREDIT_TIERS;

export { Stripe };
