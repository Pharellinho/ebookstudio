import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CheckoutRedirect } from "@/components/app/checkout-redirect";
import { ProPlans } from "@/components/sections/pro-tier-picker";
import { PRO_FEATURES } from "@/components/sections/pricing-table";
import { getCurrentProfile } from "@/lib/auth/session";
import { tierFor } from "@/lib/billing/plans";

export const metadata: Metadata = {
  title: "Upgrade",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/upgrade">;

/**
 * The one door to Pro.
 * - /upgrade (every "Get Pro" button in the app): pick one of the six tiers.
 * - /upgrade?credits=300 (a tier already picked, on /pricing or here):
 *   opens Stripe Checkout for that tier.
 * Signed out, Clerk brings the visitor back here after signing in or up.
 * An account that already pays goes to Settings, where the tier is changed.
 */
export default async function UpgradePage({ searchParams }: Props) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  const { credits } = await searchParams;
  const tier = tierFor(Array.isArray(credits) ? credits[0] : credits);
  if (profile.billing.plan !== "free") {
    redirect(tier ? `/account?tier=${tier.credits}` : "/account?tab=plan");
  }

  if (!tier) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-8 text-center">
          <h1 className="font-display text-3xl font-extrabold tracking-tight">
            Choose your Pro plan
          </h1>
          <p className="mt-2 text-muted-foreground">
            Every tier has every feature. Pick how many credits you need each month.
          </p>
        </div>
        <ProPlans features={PRO_FEATURES} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl py-8">
      <p className="text-center text-[10px] font-bold uppercase tracking-wide text-primary-strong">
        Pro · {tier.credits.toLocaleString("en-US")} credits a month · ${tier.price}/mo
      </p>
      <div className="mt-4">
        <CheckoutRedirect credits={tier.credits} />
      </div>
    </div>
  );
}
