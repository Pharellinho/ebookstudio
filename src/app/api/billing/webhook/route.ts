import { after, NextResponse } from "next/server";
import { getStripe, stripeConfigured, Stripe } from "@/lib/billing/stripe";
import {
  grantForPaidInvoice,
  removeCreditsForRefund,
  syncSubscription,
  zeroForDispute,
  zeroForFailedRenewal,
} from "@/lib/billing/subscription";
import { findOrderByPaymentIntent, markOrderExpired } from "@/lib/print/orders";
import { cancelPrinterJobOf, settlePaidCheckout, submitPrintOrder, sweepPrintOrders } from "@/lib/print/process";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Stripe calls this, not the browser: no Clerk, no origin check. The
 * signature on the raw body is the only door, and a bad one is a 400.
 *
 * Two layers keep a redelivered event harmless: an event id already
 * recorded in `stripe_events` is skipped, and every credit movement carries
 * its own op key (the invoice id, the charge id…) that the database refuses
 * to apply twice — so even two deliveries racing each other move credits
 * once.
 */

/* A paid printed copy is sent to the printer right after this answers, in
   after(): rendering and uploading the files takes longer than Stripe waits
   for a webhook. after() lives as long as the function, hence 300 s. If it
   is cut short, the order stays paid/preparing and the sweep (or the next
   GET of the print route) picks it up again. */
export const maxDuration = 300;

/** A Checkout opened by the print route (one-time payment for a paperback). */
function isPrintCheckout(session: Stripe.Checkout.Session): boolean {
  return session.mode === "payment" && session.metadata?.kind === "print_order";
}

/**
 * A print Checkout that is paid (card: on completion; delayed methods: on
 * async_payment_succeeded). Recording the payment happens here, inside the
 * handler, so a database error is a 500 and Stripe retries. Submitting to
 * the printer runs after the answer; submitPrintOrder never throws and its
 * claim makes a second delivery of the event harmless.
 */
async function settlePrintCheckout(session: Stripe.Checkout.Session): Promise<void> {
  /* The event's payload is rendered in the webhook endpoint's API version,
     which may predate collected_information.shipping_details: the address
     would then be missing and the order refunded. Re-read through the SDK,
     in its pinned version, as the polling path already does. */
  const fresh = await getStripe().checkout.sessions.retrieve(session.id);
  const orderId = await settlePaidCheckout(fresh);
  after(async () => {
    if (orderId) await submitPrintOrder(orderId);
    await sweepPrintOrders();
  });
}

async function alreadyHandled(eventId: string): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return false;
  const { data } = await supabase.from("stripe_events").select("id").eq("id", eventId).maybeSingle();
  return Boolean(data);
}

async function markHandled(event: Stripe.Event): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;
  await supabase.from("stripe_events").upsert({ id: event.id, type: event.type }, { onConflict: "id", ignoreDuplicates: true });
}

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!stripeConfigured() || !secret) {
    return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });
  }
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "missing_signature" }, { status: 400 });

  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await request.text(), signature, secret);
  } catch (error) {
    console.error("stripe webhook signature failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }

  if (await alreadyHandled(event.id)) return NextResponse.json({ received: true, duplicate: true });

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        if (isPrintCheckout(session)) {
          await settlePrintCheckout(session);
          break;
        }
        if (session.mode !== "subscription" || !session.subscription) break;
        const id = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
        const subscription = await stripe.subscriptions.retrieve(id);
        const owner = session.client_reference_id ?? session.metadata?.clerk_user_id ?? undefined;
        await syncSubscription(subscription, owner);
        break;
      }
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object;
        if (isPrintCheckout(session)) await settlePrintCheckout(session);
        break;
      }
      case "checkout.session.expired": {
        const session = event.data.object;
        if (isPrintCheckout(session)) await markOrderExpired(session.id);
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed": {
        const subscription = await stripe.subscriptions.retrieve(event.data.object.id);
        await syncSubscription(subscription);
        break;
      }
      case "invoice.paid": {
        // Read again: the event's copy can be older than the invoice.
        const invoice = await stripe.invoices.retrieve(event.data.object.id!);
        await grantForPaidInvoice(invoice);
        break;
      }
      case "invoice.payment_failed": {
        await zeroForFailedRenewal(event.data.object);
        break;
      }
      case "charge.refunded": {
        const charge = event.data.object;
        await removeCreditsForRefund(charge);
        /* A printed copy refunded by hand in Stripe: its printer job may
           still be open, and would print and ship for free. */
        const paymentIntent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
        const printOrder = paymentIntent ? await findOrderByPaymentIntent(paymentIntent) : null;
        if (printOrder?.status === "refunded") after(() => cancelPrinterJobOf(printOrder.id));
        break;
      }
      case "customer.subscription.pending_update_expired": {
        /* The card was never confirmed: the price did not change. Void the
           upgrade's invoice so it cannot be paid later for nothing. */
        const subscription = await stripe.subscriptions.retrieve(event.data.object.id, { expand: ["latest_invoice"] });
        const latest = subscription.latest_invoice;
        if (latest && typeof latest !== "string" && latest.id && latest.status === "open" && latest.billing_reason === "subscription_update") {
          await stripe.invoices.voidInvoice(latest.id);
        }
        break;
      }
      case "charge.dispute.created": {
        await zeroForDispute(event.data.object);
        break;
      }
      default:
        break;
    }
  } catch (error) {
    /* A 500 makes Stripe retry later, which is what we want when the
       database was the problem. Nothing is marked handled. */
    console.error(`stripe webhook ${event.type} failed`, error);
    return NextResponse.json({ error: "handler_failed" }, { status: 500 });
  }

  await markHandled(event);
  return NextResponse.json({ received: true });
}
