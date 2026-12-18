import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { getBookForUser } from "@/lib/books";
import { getStripe, Stripe } from "@/lib/billing/stripe";
import { ensureStripeCustomer, readBilling } from "@/lib/billing/subscription";
import { COLORING_PRODUCT, printCountry, type PrintSpeed } from "@/lib/print/catalog";
import { attachCheckoutSession, createPendingOrder } from "@/lib/print/orders";
import { printAvailable, printEligibility, printerLoginWorks, quotePrintShipping } from "@/lib/print/process";
import type { PrintOrderRow } from "@/lib/print/types";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

const CHECKOUT_LIMIT = 10;
const CHECKOUT_WINDOW_MS = 60 * 60 * 1000;

/* A Checkout stays open an hour: the shipping price was quoted now, and an
   order left unpaid should not sit in the list for a day. Stripe needs at
   least 30 minutes left when the session is created. */
const CHECKOUT_OPEN_SECONDS = 60 * 60;
const STRIPE_MIN_OPEN_SECONDS = 31 * 60;

const SPEED_NAMES: Record<PrintSpeed, string> = { standard: "Standard", faster: "Faster" };

const MADE_TO_ORDER_NOTE =
  "Your book is printed to order, just for you. It can't be returned or exchanged unless it arrives damaged or misprinted.";

function isSpeed(value: unknown): value is PrintSpeed {
  return value === "standard" || value === "faster";
}

/* Same shape as the browser's crypto.randomUUID(), with some slack. */
function isRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9-]{8,100}$/.test(value);
}

function cleanTitle(title: string | null): string {
  const clean = (title ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "Coloring book";
  return clean.length > 120 ? `${clean.slice(0, 119)}…` : clean;
}

function businessDays(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/**
 * The Checkout's parameters, built from the order row alone (never from a
 * fresh quote): a retried request then sends exactly the same parameters,
 * which Stripe's idempotency key requires.
 */
function checkoutParams(input: {
  order: PrintOrderRow;
  customer: string;
  userId: string;
  origin: string;
  expiresAt: number;
}): Stripe.Checkout.SessionCreateParams {
  const { order } = input;
  const bookId = order.book_id ?? "";
  const metadata = { kind: "print_order", order_id: order.id, clerk_user_id: input.userId, book_id: bookId };
  const quoted = order.quoted_cost ?? {};
  const speed: PrintSpeed = isSpeed(quoted.speed) ? quoted.speed : "standard";
  const daysMin = businessDays(quoted.daysMin);
  const daysMax = businessDays(quoted.daysMax);
  const estimate: Stripe.Checkout.SessionCreateParams.ShippingOption.ShippingRateData.DeliveryEstimate = {};
  if (daysMin !== null) estimate.minimum = { unit: "business_day", value: daysMin };
  if (daysMax !== null) estimate.maximum = { unit: "business_day", value: Math.max(daysMax, daysMin ?? 0) };

  return {
    mode: "payment",
    customer: input.customer,
    submit_type: "pay",
    /* Cards only (Apple Pay and Google Pay are cards too): the payment is
       final when Checkout completes, so the book goes to the printer at
       once. Delayed methods (bank debits) would leave a paid-looking order
       waiting days, and the Terms and refund email speak of a card. */
    payment_method_types: ["card"],
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: order.currency,
          unit_amount: order.book_amount,
          product_data: {
            name: `Printed copy: ${cleanTitle(order.book_title)}`,
            description: "8.5 × 11 in paperback, made to order",
          },
        },
      },
    ],
    shipping_address_collection: {
      allowed_countries: [order.shipping_country as Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry],
    },
    shipping_options: [
      {
        shipping_rate_data: {
          type: "fixed_amount",
          fixed_amount: { amount: order.shipping_amount, currency: order.currency },
          display_name: SPEED_NAMES[speed],
          ...(daysMin !== null || daysMax !== null ? { delivery_estimate: estimate } : {}),
        },
      },
    ],
    phone_number_collection: { enabled: true },
    client_reference_id: input.userId,
    metadata,
    payment_intent_data: { metadata, description: `Printed copy: ${cleanTitle(order.book_title)}` },
    custom_text: { submit: { message: MADE_TO_ORDER_NOTE } },
    expires_at: input.expiresAt,
    success_url: `${input.origin}/coloring/${bookId}?print=success&order=${order.id}`,
    cancel_url: `${input.origin}/coloring/${bookId}?print=cancelled`,
  };
}

/**
 * POST { country, speed, requestId, acceptMadeToOrder: true } → { url }
 *
 * Opens a Stripe Checkout for one printed copy of a finished coloring book.
 * The price is quoted again here, from the printer, and written on the
 * order before Stripe sees it: nothing the browser sends sets an amount.
 * The address and phone are typed in Checkout (the printer needs both).
 *
 * One order per click: the browser's requestId makes a double click or a
 * retried request land on the same order and the same Checkout. A
 * subscription Checkout of the same customer is never expired from here
 * (nor this one from there).
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!printAvailable()) return NextResponse.json({ error: "print_unavailable" }, { status: 503 });

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const input = typeof payload === "object" && payload ? (payload as Record<string, unknown>) : {};
  if (input.acceptMadeToOrder !== true) return NextResponse.json({ error: "must_accept" }, { status: 400 });
  const country = printCountry(input.country);
  if (!country) return NextResponse.json({ error: "invalid_country" }, { status: 400 });
  if (!isSpeed(input.speed)) return NextResponse.json({ error: "invalid_speed" }, { status: 400 });
  if (!isRequestId(input.requestId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const speed = input.speed;
  const requestId = input.requestId;

  const { id } = await params;
  const book = await getBookForUser(id, profile.id);
  if (!book) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const eligibility = await printEligibility(book);
  if (!eligibility.eligible) return NextResponse.json({ error: eligibility.reason }, { status: 409 });

  const rate = await checkRateLimit(`print:checkout:${profile.id}`, { limit: CHECKOUT_LIMIT, windowMs: CHECKOUT_WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  /* The quote needs no login at the printer; everything after payment does.
     Checked here, before any money moves, so wrong or expired Lulu keys
     switch printing off instead of taking payments that cannot print. */
  if (!(await printerLoginWorks(eligibility.pageCount))) {
    return NextResponse.json({ error: "print_unavailable" }, { status: 503 });
  }

  /* The price, from the printer, now. */
  let quote: Awaited<ReturnType<typeof quotePrintShipping>>;
  try {
    quote = await quotePrintShipping(country, eligibility.pageCount);
  } catch (error) {
    console.error("print checkout: quote failed", country.code, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "quote_failed" }, { status: 502 });
  }
  const chosen = quote.quotes.find((item) => item.speed === speed);
  const option = quote.options[speed];
  if (!chosen || !option) return NextResponse.json({ error: "speed_unavailable" }, { status: 409 });

  let order: PrintOrderRow;
  let created: boolean;
  try {
    ({ order, created } = await createPendingOrder({
      userId: profile.id,
      bookId: book.id,
      requestId,
      bookTitle: cleanTitle(book.title),
      product: COLORING_PRODUCT,
      pageCount: eligibility.pageCount,
      currency: quote.currency,
      bookAmount: quote.bookAmount,
      shippingAmount: chosen.amount,
      shippingLevel: chosen.level,
      shippingCountry: country.code,
      quotedCost: {
        speed,
        level: chosen.level,
        carrier: option.carrier,
        costExclTax: option.costExclTax,
        currency: option.currency,
        daysMin: chosen.daysMin,
        daysMax: chosen.daysMax,
        traceable: chosen.traceable,
        quoteState: country.quoteState ?? null,
        quotedAt: new Date().toISOString(),
      },
    }));
  } catch (error) {
    console.error("print checkout: order not created", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "checkout_failed" }, { status: 502 });
  }
  if (order.book_id !== book.id || order.user_id !== profile.id) {
    return NextResponse.json({ error: "invalid_request" }, { status: 409 });
  }

  try {
    const stripe = getStripe();

    /* The same click again (double click, retried request): its Checkout,
       if it is still open; otherwise this click is over and the browser
       must start a new one (a new requestId). */
    if (!created) {
      if (order.stripe_checkout_session_id) {
        const existing = await stripe.checkout.sessions.retrieve(order.stripe_checkout_session_id);
        if (existing.status === "open" && existing.url) return NextResponse.json({ url: existing.url });
        if (existing.status === "complete") return NextResponse.json({ error: "already_paid" }, { status: 409 });
        return NextResponse.json({ error: "checkout_expired" }, { status: 409 });
      }
      if (order.status !== "pending_payment") return NextResponse.json({ error: "checkout_expired" }, { status: 409 });
    }

    /* Tied to the order's creation, so a retry of a request that died
       before saving the session sends the same parameters (and gets the
       same session back from Stripe's idempotency key). */
    const expiresAt = Math.floor(Date.parse(order.created_at) / 1000) + CHECKOUT_OPEN_SECONDS;
    if (expiresAt - Math.floor(Date.now() / 1000) < STRIPE_MIN_OPEN_SECONDS) {
      return NextResponse.json({ error: "checkout_expired" }, { status: 409 });
    }

    let billing;
    try {
      billing = await readBilling(profile.id);
    } catch (error) {
      console.error("print checkout: billing read failed", error instanceof Error ? error.message : error);
      return NextResponse.json({ error: "billing_unavailable" }, { status: 503 });
    }
    const customer = await ensureStripeCustomer({
      id: profile.id,
      email: profile.email,
      displayName: profile.displayName,
      stripeCustomerId: billing.stripeCustomerId,
    });

    const origin = new URL(request.url).origin;
    const session = await stripe.checkout.sessions.create(
      checkoutParams({ order, customer, userId: profile.id, origin, expiresAt }),
      { idempotencyKey: `print-checkout-${order.id}` },
    );
    if (!session.url) throw new Error("checkout session without url");
    await attachCheckoutSession(order.id, session.id);
    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("print checkout failed", order.id, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "checkout_failed" }, { status: 502 });
  }
}
