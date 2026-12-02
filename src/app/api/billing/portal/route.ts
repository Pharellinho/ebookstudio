import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { ensurePortalConfiguration, getStripe, stripeConfigured, type Stripe } from "@/lib/billing/stripe";
import { readBilling, type Billing } from "@/lib/billing/subscription";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

const LIMIT = 20;
const WINDOW_MS = 60 * 60 * 1000;
const FLOWS = new Set(["payment_method_update", "subscription_cancel"]);
type Flow = "payment_method_update" | "subscription_cancel";

/**
 * POST [{ flow? }] → { url }
 *
 * Stripe's own billing portal: invoices, card and cancellation. Changing
 * the credit tier is NOT offered there: it goes through /api/billing/tier,
 * which applies the credits rule (up now with a new cycle, down at renewal).
 * Only for an account that has a Stripe customer, so has paid at least once.
 *
 * With a `flow`, the portal opens straight on that task ("Update card",
 * "Cancel plan") and comes back to Settings once it is done.
 */
export async function POST(request: Request) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const profile = await getCurrentProfile();
  if (!profile) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!stripeConfigured()) return NextResponse.json({ error: "billing_not_configured" }, { status: 503 });

  /* The body is optional: an empty POST opens the portal's home page. */
  let flow: Flow | null = null;
  const text = await request.text().catch(() => "");
  if (text.trim()) {
    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    const asked = typeof payload === "object" && payload ? (payload as { flow?: unknown }).flow : undefined;
    if (asked !== undefined && asked !== null) {
      if (typeof asked !== "string" || !FLOWS.has(asked)) {
        return NextResponse.json({ error: "invalid_flow" }, { status: 400 });
      }
      flow = asked as Flow;
    }
  }

  let billing: Billing;
  try {
    billing = await readBilling(profile.id);
  } catch (error) {
    console.error("billing portal: billing read failed", error);
    return NextResponse.json({ error: "billing_unavailable" }, { status: 503 });
  }
  const customer = billing.stripeCustomerId;
  if (!customer) return NextResponse.json({ error: "no_customer" }, { status: 409 });
  if (flow === "subscription_cancel" && !billing.stripeSubscriptionId) {
    return NextResponse.json({ error: "no_subscription" }, { status: 409 });
  }

  const rate = await checkRateLimit(`billing:portal:${profile.id}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const returnUrl = `${new URL(request.url).origin}/account?tab=plan`;
  let flowData: Stripe.BillingPortal.SessionCreateParams.FlowData | undefined;
  if (flow) {
    flowData = {
      type: flow,
      ...(flow === "subscription_cancel" && billing.stripeSubscriptionId
        ? { subscription_cancel: { subscription: billing.stripeSubscriptionId } }
        : {}),
      after_completion: { type: "redirect", redirect: { return_url: returnUrl } },
    };
  }

  try {
    const configuration = await ensurePortalConfiguration();
    const session = await getStripe().billingPortal.sessions.create({
      customer,
      configuration,
      return_url: returnUrl,
      ...(flowData ? { flow_data: flowData } : {}),
    });
    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("billing portal failed", error);
    return NextResponse.json({ error: "portal_failed" }, { status: 502 });
  }
}
