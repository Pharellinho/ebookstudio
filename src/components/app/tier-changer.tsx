"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { CREDIT_TIERS, tierFor } from "@/lib/billing/plans";

const MESSAGES: Record<string, string> = {
  payment_failed: "Your card was declined, so nothing changed. Update it in Manage billing and try again.",
  subscription_cancelling: "Your plan is set to end. Resume it in Manage billing before changing tiers.",
  upgrade_pending: "An upgrade is already on its way. Refresh this page in a minute; if your bank asked for a confirmation, finish it first.",
  renewal_in_progress: "Your monthly renewal is due within two hours or is being billed. Try again after it, when your new credits are in.",
  payment_overdue: "Your last payment did not go through. Update your card in Manage billing first.",
  downgrade_at_renewal: "Smaller tiers start at a renewal: cancel in Manage billing, then subscribe again to the tier you want once your period ends.",
  rate_limited: "Too many changes in a row. Give it a few minutes.",
  billing_not_configured: "Payments are not switched on yet.",
};

/* Whole days from now until an ISO date, for the proration sentence. */
function daysUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const end = Date.parse(iso);
  return Number.isFinite(end) ? Math.max(0, Math.ceil((end - Date.now()) / 86_400_000)) : null;
}

/**
 * Upgrade of a Pro account to a bigger credit tier, now. Stripe charges the
 * price difference for the days left in the period, and the balance gains
 * the credit difference for those same days; the renewal date stays.
 */
export function TierChanger({
  current,
  preselect,
  periodEnd,
}: {
  current: number;
  preselect?: number | null;
  /** ISO end of the current period, to estimate the prorated credits. */
  periodEnd?: string | null;
}) {
  const router = useRouter();
  const higher = CREDIT_TIERS.filter((tier) => tier.credits > current);
  const initial = higher.find((tier) => tier.credits === preselect)?.credits ?? higher[0]?.credits ?? current;
  const [credits, setCredits] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (higher.length === 0) {
    return (
      <p className="mt-5 text-xs text-muted-foreground">
        You are on the biggest tier: {current.toLocaleString("en-US")} credits a month.
      </p>
    );
  }

  const target = tierFor(credits);
  const currentTier = tierFor(current);

  async function apply() {
    if (busy || !target) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await fetch("/api/billing/tier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credits }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        added?: number;
        error?: string;
        url?: string | null;
      } | null;
      if ((json?.error === "requires_action" || json?.error === "upgrade_pending") && json.url) {
        // The bank wants the card confirmed: Stripe's page does it.
        window.location.assign(json.url);
        return;
      }
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "tier_change_failed");
      setDone(
        `Done. You are now on ${target.credits.toLocaleString("en-US")} credits a month, and ${(json.added ?? 0).toLocaleString("en-US")} credits were added for the rest of this period.`,
      );
      router.refresh();
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setError(MESSAGES[code] ?? "The upgrade did not go through. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  const daysLeft = daysUntil(periodEnd);

  return (
    <div className="mt-5 rounded-xl border border-border/80 p-4">
      <label htmlFor="tier" className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        Need more credits?
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <select
          id="tier"
          value={credits}
          onChange={(event) => {
            setCredits(Number(event.target.value));
            setDone(null);
            setError(null);
          }}
          className="cursor-pointer rounded-xl border border-border bg-background px-3 py-2 text-sm font-semibold outline-none focus:border-foreground"
        >
          {higher.map((tier) => (
            <option key={tier.credits} value={tier.credits}>
              {tier.credits.toLocaleString("en-US")} credits · ${tier.price}/mo
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void apply()}
          disabled={busy}
          className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
          Upgrade now
        </button>
      </div>
      {target && currentTier ? (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          You pay the price difference for the {daysLeft !== null ? `${daysLeft} days` : "days"} left in this period,
          and get the credit difference for those same days, added to what you have. From your renewal: $
          {target.price}/mo for {target.credits.toLocaleString("en-US")} credits.
        </p>
      ) : null}
      {done ? <p className="mt-2 text-xs font-semibold text-foreground">{done}</p> : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
