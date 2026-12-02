import { NextResponse, type NextRequest } from "next/server";
import { verifyWebhook } from "@clerk/nextjs/webhooks";
import { stripeConfigured } from "@/lib/billing/stripe";
import { cancelBillingOfDeletedAccount } from "@/lib/billing/subscription";

/**
 * Clerk calls this, not the browser: the signature (checked with the secret
 * in CLERK_WEBHOOK_SIGNING_SECRET) is the only door, and a bad one is a 400.
 *
 * user.deleted: someone deleted their account from Profile. Their Stripe
 * subscription is cancelled now, because without the Clerk user nobody can
 * sign in to reach Manage billing any more, and Stripe would keep charging.
 * The profile row and its books are left alone; if the same email signs up
 * again, ensureProfile frees the address then (see releaseStaleEmail).
 *
 * Clerk retries anything that is not a 2xx, and a second run finds nothing
 * left to cancel, so a failure answers 500 to be tried again.
 */
export async function POST(request: NextRequest) {
  let event: Awaited<ReturnType<typeof verifyWebhook>>;
  try {
    event = await verifyWebhook(request);
  } catch (error) {
    console.error("clerk webhook verification failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }

  if (event.type !== "user.deleted" || !event.data.id) return NextResponse.json({ received: true });
  if (!stripeConfigured()) return NextResponse.json({ received: true, billing: "not_configured" });

  try {
    const cancelled = await cancelBillingOfDeletedAccount(event.data.id);
    return NextResponse.json({ received: true, cancelled });
  } catch (error) {
    console.error("clerk webhook: cancelling the deleted account's billing failed", event.data.id, error);
    return NextResponse.json({ error: "billing_cancel_failed" }, { status: 500 });
  }
}
