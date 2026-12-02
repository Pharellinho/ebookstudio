import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CheckoutRedirect } from "@/components/app/checkout-redirect";
import { getCurrentProfile } from "@/lib/auth/session";
import { DEFAULT_TIER, tierFor } from "@/lib/billing/plans";

export const metadata: Metadata = {
  title: "Upgrade",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/upgrade">;

/**
 * /upgrade?credits=300 — the one door to Pro. Signed out, Clerk brings the
 * visitor back here after signing in or up; signed in, the page opens
 * Stripe Checkout for that credit tier. An account that already pays goes
 * to its account page, where the tier is changed.
 */
export default async function UpgradePage({ searchParams }: Props) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  const { credits } = await searchParams;
  const tier = tierFor(Array.isArray(credits) ? credits[0] : credits) ?? DEFAULT_TIER;
  if (profile.billing.plan !== "free") redirect(`/account?tier=${tier.credits}`);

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
