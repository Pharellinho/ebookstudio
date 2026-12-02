import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { UserProfile } from "@clerk/nextjs";
import { AlertCircle, ArrowRight, CalendarClock, CheckCircle2, Minus, Plus } from "lucide-react";
import { ManageBillingButton } from "@/components/app/manage-billing-button";
import { TierChanger } from "@/components/app/tier-changer";
import { getCurrentProfile } from "@/lib/auth/session";
import { DEFAULT_TIER, PLAN_NAMES, tierFor } from "@/lib/billing/plans";
import { recentLedger } from "@/lib/billing/credits";
import { stripeConfigured } from "@/lib/billing/stripe";
import { loadBilling, syncCheckoutSession, type Billing } from "@/lib/billing/subscription";

const LEDGER_LABEL: Record<string, string> = {
  first_cycle: "Pro started",
  cycle_renewal: "Monthly renewal",
  tier_upgrade: "Tier upgrade",
  book_created: "Book",
  cover_run: "Cover run",
  refund: "Refund",
  book_not_created: "Refund: book not created",
  book_deleted_unwritten: "Refund: unwritten book deleted",
  cover_run_failed: "Refund: covers not drawn",
  cover_run_not_started: "Refund: cover run not started",
  renewal_unpaid: "Renewal unpaid",
  subscription_ended: "Plan ended",
  payment_refunded: "Payment refunded",
};

export const metadata: Metadata = {
  title: "Profile",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/account">;

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

/** One sentence on where the subscription stands, for the account page. */
function statusLine(billing: Billing): { text: string; warn: boolean; danger?: boolean } | null {
  const date = formatDate(billing.currentPeriodEnd);
  if (billing.plan === "free") return null;
  if (billing.subscriptionStatus === "past_due") {
    return { text: "The last payment failed. Update your card in Manage billing to keep your plan.", warn: true, danger: true };
  }
  if (billing.cancelAtPeriodEnd) {
    return {
      text: date
        ? `Cancelled. Pro and your remaining credits stay until ${date}. To keep Pro, resume it in Manage billing.`
        : "Cancelled at the end of the period.",
      warn: true,
    };
  }
  if (billing.subscriptionStatus === "trialing") {
    return { text: date ? `Trial until ${date}.` : "On trial.", warn: false };
  }
  return {
    text: date ? `Renews on ${date}, when your balance is reset to your tier's credits.` : "Active.",
    warn: false,
  };
}

export default async function AccountPage({ searchParams }: Props) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  /* Back from Stripe. /api/billing/return has normally applied the session
     already and dropped its id, so the plan read for this request (sidebar
     included) is the paid one. With the id still here (that sync failed, or
     a Checkout opened before the return route existed) the page tries once
     more; any failure just leaves it to the webhook. */
  const { checkout, session_id: sessionId, tier: wantedTier } = await searchParams;
  let justPaid = false;
  let billing = profile.billing;
  if (checkout === "success" && typeof sessionId === "string" && stripeConfigured()) {
    try {
      justPaid = await syncCheckoutSession(sessionId, profile.id);
      if (justPaid) billing = await loadBilling(profile.id);
    } catch (error) {
      console.error("checkout return sync failed", error);
    }
  } else if (checkout === "success") {
    justPaid = billing.plan !== "free";
  }

  const paid = billing.plan !== "free";
  /* Deleting the account while Pro still renews would leave Stripe billing
     someone who can no longer sign in to stop it. Clerk's delete button is
     hidden until the plan is cancelled (it then ends on its own date). */
  const renewing = paid && !billing.cancelAtPeriodEnd;
  const status = statusLine(billing);
  const currentTier = tierFor(billing.creditsTier);
  const ledger = paid ? await recentLedger(profile.id) : [];
  const periodEnd = formatDate(billing.currentPeriodEnd);
  const meter = currentTier
    ? Math.min(100, Math.max(0, Math.round((billing.creditsBalance / currentTier.credits) * 100)))
    : 0;
  const preselect = Number(Array.isArray(wantedTier) ? wantedTier[0] : wantedTier) || null;

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-6 font-display text-3xl font-extrabold tracking-tight">Profile</h1>

      <section
        aria-labelledby="plan-heading"
        className="mb-6 overflow-hidden rounded-2xl border border-border/80 bg-background shadow-[0_8px_30px_rgba(0,0,0,0.05)]"
      >
        {justPaid ? (
          <p className="flex items-center gap-2 border-b border-border/70 bg-primary-soft px-6 py-3 text-sm font-semibold text-foreground">
            <CheckCircle2 className="size-4 shrink-0 text-primary-strong" aria-hidden="true" />
            Thank you. Pro is on: your credits are ready and every export is open.
          </p>
        ) : null}

        <div className="flex flex-wrap items-start justify-between gap-4 p-6">
          <div className="min-w-0">
            <p id="plan-heading" className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              Your plan
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="font-display text-3xl font-extrabold tracking-tight">{PLAN_NAMES[billing.plan]}</span>
              {currentTier ? (
                <span className="rounded-full bg-surface-warm px-3 py-1 text-xs font-bold text-foreground ring-1 ring-border">
                  {currentTier.credits.toLocaleString("en-US")} credits a month · ${currentTier.price}/mo
                </span>
              ) : null}
            </div>
            {!paid ? (
              <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
                {billing.freeBookUsed
                  ? "Your free book is written. Pro opens the exports, the coloring studio and more books."
                  : "Your first book is free, read in full on screen. Pro opens the exports, the coloring studio and more books."}
              </p>
            ) : null}
          </div>
          {paid ? (
            <ManageBillingButton />
          ) : (
            <div className="flex flex-col items-start gap-1 sm:items-end">
              <Link
                href={`/upgrade?credits=${DEFAULT_TIER.credits}`}
                prefetch={false}
                className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong"
              >
                Get Pro · ${DEFAULT_TIER.price}/mo
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <Link href="/pricing" className="text-xs font-semibold text-muted-foreground underline-offset-4 hover:underline">
                Compare plans
              </Link>
            </div>
          )}
        </div>

        {paid ? (
          <div className="border-t border-border/70 bg-surface-warm px-6 py-5">
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
              <p className="flex items-baseline gap-2">
                <span className="font-display text-4xl font-extrabold tabular-nums tracking-tight">
                  {billing.creditsBalance.toLocaleString("en-US")}
                </span>
                <span className="text-sm text-muted-foreground">
                  {currentTier
                    ? `of ${currentTier.credits.toLocaleString("en-US")} credits left this cycle`
                    : "credits left this cycle"}
                </span>
              </p>
              {periodEnd ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CalendarClock className="size-3.5" aria-hidden="true" />
                  {billing.cancelAtPeriodEnd
                    ? `Plan ends ${periodEnd}`
                    : currentTier
                      ? `Resets to ${currentTier.credits.toLocaleString("en-US")} on ${periodEnd}`
                      : `Renews on ${periodEnd}`}
                </p>
              ) : null}
            </div>
            {currentTier ? (
              <div
                className="mt-3 h-2 overflow-hidden rounded-full bg-primary-soft"
                role="progressbar"
                aria-label="Credits left this cycle"
                aria-valuemin={0}
                aria-valuemax={currentTier.credits}
                aria-valuenow={billing.creditsBalance}
              >
                <div className="h-full rounded-full bg-primary" style={{ width: `${meter}%` }} />
              </div>
            ) : null}
            {status?.warn ? (
              <p
                className={
                  status.danger
                    ? "mt-4 flex items-start gap-2 rounded-xl border border-destructive/30 bg-background px-3 py-2.5 text-sm font-semibold text-destructive"
                    : "mt-4 flex items-start gap-2 rounded-xl border border-primary/40 bg-background px-3 py-2.5 text-sm font-semibold text-foreground"
                }
              >
                <AlertCircle
                  className={status.danger ? "mt-0.5 size-4 shrink-0" : "mt-0.5 size-4 shrink-0 text-primary-strong"}
                  aria-hidden="true"
                />
                {status.text}
              </p>
            ) : null}
          </div>
        ) : null}

        {paid && currentTier && !billing.cancelAtPeriodEnd ? (
          <div className="px-6 pb-1">
            <TierChanger current={currentTier.credits} preselect={preselect} periodEnd={billing.currentPeriodEnd} />
          </div>
        ) : null}

        {ledger.length > 0 ? (
          <div className="px-6 pt-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Recent credit activity</p>
            <ul className="mt-2 divide-y divide-border/60">
              {ledger.map((row) => (
                <li key={`${row.created_at}-${row.reason}`} className="flex items-center gap-3 py-2.5">
                  <span
                    className={
                      row.delta > 0
                        ? "grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary-strong"
                        : "grid size-7 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
                    }
                    aria-hidden="true"
                  >
                    {row.delta > 0 ? <Plus className="size-3.5" /> : <Minus className="size-3.5" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{LEDGER_LABEL[row.reason] ?? row.reason}</span>
                    <span className="block text-xs text-muted-foreground">{formatDate(row.created_at)}</span>
                  </span>
                  <span className="font-display text-sm font-extrabold tabular-nums">
                    {row.delta > 0 ? "+" : ""}
                    {row.delta.toLocaleString("en-US")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {paid ? (
          <p className="px-6 pb-6 pt-4 text-xs text-muted-foreground">
            Invoices, card and cancellation live in Manage billing, run by Stripe.
            {renewing ? " To delete your account, cancel Pro there first." : null}
          </p>
        ) : null}
      </section>

      <div className="overflow-hidden rounded-2xl border border-border/80 bg-background shadow-[0_8px_30px_rgba(0,0,0,0.05)]">
        <UserProfile
          routing="hash"
          appearance={{
            elements: {
              rootBox: "w-full",
              cardBox: "w-full shadow-none",
              card: "shadow-none border-0",
              // A style object, not a Tailwind class, so Clerk's own styles cannot override it.
              ...(renewing ? { profileSection__danger: { display: "none" } } : {}),
            },
            variables: {
              colorPrimary: "#d4a017",
            },
          }}
        />
      </div>
    </div>
  );
}
