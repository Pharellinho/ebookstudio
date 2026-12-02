import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { stripeConfigured } from "@/lib/billing/stripe";
import { syncCheckoutSession } from "@/lib/billing/subscription";

/**
 * GET ?session_id=cs_… — where Stripe sends the browser after a payment.
 *
 * Applies the session (the webhook is often not in yet), THEN redirects to
 * /account, so the whole page renders from the new plan. When this ran
 * inside the account page, the sidebar had already been drawn from the old
 * plan and kept saying "Free plan · Upgrade" until a full reload, which made
 * new customers think the payment had failed.
 *
 * Safe to call more than once: the sync only copies what Stripe holds, and
 * only for the account that started the session.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  const target = new URL("/account", url.origin);
  target.searchParams.set("checkout", "success");

  let synced = false;
  if (sessionId && stripeConfigured()) {
    const profile = await getCurrentProfile();
    if (profile) {
      try {
        synced = await syncCheckoutSession(sessionId, profile.id);
      } catch (error) {
        console.error("checkout return sync failed", error);
      }
    }
  }

  // Not applied here (signed out, Stripe slow): the account page tries again.
  if (!synced && sessionId) target.searchParams.set("session_id", sessionId);
  return NextResponse.redirect(target, 303);
}
