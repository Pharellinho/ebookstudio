"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { CREDIT_TIERS, GUIDE_CREDITS, tierFor } from "@/lib/billing/plans";
import { formatDate, formatMoney } from "@/lib/billing/format";
import { InlineError, InlineNote } from "@/components/app/settings/settings-card";
import { StatusChip } from "@/components/app/settings/status-chip";
import { revealTarget, useSettings } from "@/components/app/settings/settings-tabs";
import { btnDark, btnSecondary, textLink } from "@/components/app/settings/ui";

export type LadderBlock = null | "cancelling" | "past_due" | "renewing_soon" | "pending";

const UPGRADE_ERRORS: Record<string, string> = {
  subscription_cancelling: "Resume Pro first, then you can upgrade.",
  payment_overdue: "Update your payment method first.",
  payment_failed: "Your card was declined. Nothing was charged. Update your payment method and try again.",
  downgrade_at_renewal: "Moving down a tier isn't self-serve yet. Send us a note through Feedback.",
  renewal_in_progress: "Your plan is renewing right now. Try again in a couple of hours.",
  upgrade_pending: "An earlier upgrade is waiting for your bank's confirmation.",
  rate_limited: "Too many attempts. Try again in a few minutes.",
  billing_not_configured: "Billing isn't set up in this environment.",
};
const DEFAULT_ERROR = "Something went wrong. Nothing was charged. Try again in a minute.";

type Preview = { amountDue: number; currency: string; added: number; daysLeft: number; renewsOn: string | null };

/**
 * The six credit tiers as one choice. Free accounts pick a size and go to
 * checkout; Pro accounts pick a bigger size, see the exact prorated price
 * Stripe will charge, and confirm.
 */
export function TierLadder({
  mode,
  current,
  preselect,
  periodEnd,
  blocked,
  pendingUrl,
}: {
  mode: "paid" | "free";
  /** Current tier credits (paid); null when free or unknown. */
  current: number | null;
  preselect: number | null;
  /** Formatted end of the period, for the cancelling note. */
  periodEnd: string | null;
  blocked: LadderBlock;
  pendingUrl: string | null;
}) {
  const floor = mode === "paid" ? (current ?? 0) : 0;
  const validPreselect: number | null =
    preselect !== null && tierFor(preselect) !== null && preselect > floor ? preselect : null;
  const [picked, setPicked] = useState<number | null>(
    mode === "free" ? (validPreselect ?? CREDIT_TIERS[0].credits) : blocked ? null : validPreselect,
  );
  const radioName = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  /* Arrived from /account?tier=750: bring the ladder into view. */
  useEffect(() => {
    if (validPreselect) requestAnimationFrame(() => revealTarget(mode === "free" ? "choose-tier" : "change-tier"));
    // Only on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const target = picked ? tierFor(picked) : null;
  const locked = mode === "paid" && blocked !== null;

  /* Blocked: one line saying why and where the account stands, not six
     greyed-out tiles. The hero holds the action that unblocks it. */
  if (locked) {
    const currentTier = current !== null ? tierFor(current) : null;
    return (
      <div>
        <InlineNote>
          {blocked === "cancelling"
            ? `Resume Pro to change your tier.${periodEnd ? ` Your plan is set to end on ${periodEnd}.` : ""}`
            : blocked === "past_due"
              ? "Update your payment method first. Tier changes open again once your account is paid up."
              : blocked === "pending"
                ? (
                    <>
                      Finish confirming your pending upgrade first.{" "}
                      {pendingUrl ? (
                        <a href={pendingUrl} className={textLink}>
                          Finish confirming
                        </a>
                      ) : null}
                    </>
                  )
                : "Your plan renews in less than 2 hours. You can upgrade once the renewal goes through."}
        </InlineNote>
        {currentTier ? (
          <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            <span className="font-semibold tabular-nums">
              {currentTier.credits.toLocaleString("en-US")} credits · ${currentTier.price}/month
            </span>
            <StatusChip tone="active">Current</StatusChip>
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <fieldset aria-describedby={mode === "paid" ? "tier-help" : undefined}>
        <legend className="sr-only">Monthly credits</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {CREDIT_TIERS.map((tier) => {
            const isCurrent = mode === "paid" && current === tier.credits;
            const disabled = mode === "paid" && tier.credits <= floor;
            return (
              <label
                key={tier.credits}
                className={`relative flex min-h-16 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3 transition-colors hover:bg-surface has-[:checked]:border-foreground has-[:checked]:ring-1 has-[:checked]:ring-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:hover:bg-background ${
                  isCurrent ? "has-[:disabled]:opacity-100" : "has-[:disabled]:opacity-50"
                }`}
              >
                <input
                  type="radio"
                  name={radioName}
                  value={tier.credits}
                  checked={picked === tier.credits}
                  disabled={disabled}
                  onChange={() => setPicked(tier.credits)}
                  className="sr-only"
                />
                <span className="min-w-0">
                  <span className="block font-display text-base font-bold tabular-nums">
                    {tier.credits.toLocaleString("en-US")} credits
                  </span>
                  <span className="block text-[13px] text-muted-foreground">
                    Up to {Math.floor(tier.credits / GUIDE_CREDITS)} How-To Guides
                  </span>
                </span>
                {isCurrent ? (
                  <StatusChip tone="active">Current</StatusChip>
                ) : (
                  <span className="shrink-0 text-sm font-semibold tabular-nums">
                    ${tier.price}
                    <span className="font-normal text-muted-foreground">/mo</span>
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </fieldset>

      {mode === "free" ? (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] text-muted-foreground" aria-live="polite">
            {target ? `$${target.price}/month, billed monthly. Cancel any time.` : null}
          </p>
          {target ? (
            <a href={`/upgrade?credits=${target.credits}`} className={`${btnDark} w-full sm:w-auto`}>
              Continue to checkout
            </a>
          ) : null}
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[13px] text-muted-foreground" aria-live="polite">
            {target
              ? `${target.credits.toLocaleString("en-US")} credits for $${target.price}/month from today.`
              : "Pick a bigger tier to see the price."}
          </p>
          <button
            ref={triggerRef}
            type="button"
            disabled={!target}
            onClick={() => dialogRef.current?.showModal()}
            className={`${btnDark} w-full sm:w-auto`}
          >
            {target ? `Upgrade to ${target.credits.toLocaleString("en-US")} credits` : "Upgrade"}
          </button>
        </div>
      )}

      {mode === "paid" && target ? (
        <UpgradeDialog
          key={target.credits}
          dialogRef={dialogRef}
          triggerRef={triggerRef}
          credits={target.credits}
          price={target.price}
        />
      ) : null}
    </div>
  );
}

function UpgradeDialog({
  dialogRef,
  triggerRef,
  credits,
  price,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  credits: number;
  price: number;
}) {
  const router = useRouter();
  const { setFlash } = useSettings();
  const titleId = useId();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewState, setPreviewState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [busy, setBusy] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Read the exact price each time the dialog opens. */
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    let controller: AbortController | null = null;

    function onOpen() {
      controller?.abort();
      controller = new AbortController();
      setPreviewState("loading");
      setError(null);
      fetch("/api/billing/tier/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credits }),
        signal: controller.signal,
      })
        .then(async (res) => {
          const json = (await res.json().catch(() => null)) as (Preview & { error?: string }) | null;
          if (!res.ok || !json || typeof json.amountDue !== "number") throw new Error(json?.error ?? "preview_unavailable");
          setPreview(json);
          setPreviewState("ready");
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          const code = err instanceof Error ? err.message : "";
          // A refusal the upgrade would give too is said now; anything else falls back to words.
          if (UPGRADE_ERRORS[code] && code !== "rate_limited") setError(UPGRADE_ERRORS[code]);
          setPreviewState("failed");
        });
    }

    /* showModal() does not fire an event; watch the open attribute. */
    const observer = new MutationObserver(() => {
      if (dialog.open) onOpen();
    });
    observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
    const onClose = () => {
      controller?.abort();
      triggerRef.current?.focus();
    };
    dialog.addEventListener("close", onClose);
    return () => {
      observer.disconnect();
      dialog.removeEventListener("close", onClose);
      controller?.abort();
    };
  }, [credits, dialogRef, triggerRef]);

  function close() {
    if (busy) return;
    dialogRef.current?.close();
  }

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/tier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credits }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        added?: number;
        syncing?: boolean;
        error?: string;
        url?: string | null;
      } | null;
      if ((json?.error === "requires_action" || json?.error === "upgrade_pending") && json.url) {
        // The bank wants the card confirmed: Stripe's page does it.
        setRedirecting(true);
        window.location.assign(json.url);
        return;
      }
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "tier_change_failed");
      const added = (json.added ?? 0).toLocaleString("en-US");
      setFlash({
        title: `You're on ${credits.toLocaleString("en-US")} credits.`,
        body: json.syncing
          ? "Upgrade paid. Your new credits appear in a few seconds."
          : `${added} credits were added to your balance.`,
      });
      setBusy(false);
      dialogRef.current?.close();
      router.refresh();
      if (json.syncing) window.setTimeout(() => router.refresh(), 3000);
      requestAnimationFrame(() => revealTarget("plan-heading"));
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setError(UPGRADE_ERRORS[code] ?? DEFAULT_ERROR);
      setBusy(false);
    }
  }

  const loading = previewState === "loading" || previewState === "idle";
  const failed = previewState === "failed";
  const skeleton = <span className="inline-block h-4 w-16 animate-pulse rounded bg-muted motion-reduce:animate-none" />;
  const renewsOn = formatDate(preview?.renewsOn ?? null);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-foreground/30"
    >
      <h2 id={titleId} className="px-6 pt-6 font-display text-xl font-bold tracking-tight">
        Upgrade to {credits.toLocaleString("en-US")} credits?
      </h2>

      {redirecting ? (
        <p className="mx-6 mt-4 flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          Your bank needs to confirm this payment. Taking you to Stripe…
        </p>
      ) : (
        <>
          {failed ? (
            <p className="mx-6 mt-4 text-sm leading-relaxed text-muted-foreground">
              You&apos;ll pay the difference for the days left in this cycle, charged to your card on file, and the
              extra credits are added right away.
            </p>
          ) : null}
          <dl className="mx-6 mt-4 divide-y divide-border rounded-xl border border-border text-sm" aria-busy={loading}>
            {failed ? null : (
              <>
                <div className="flex justify-between gap-4 px-4 py-3">
                  <dt className="text-muted-foreground">
                    Charged today
                    {preview ? (
                      <span className="mt-0.5 block text-[13px]">
                        For the {preview.daysLeft} {preview.daysLeft === 1 ? "day" : "days"} left in this cycle
                      </span>
                    ) : null}
                  </dt>
                  <dd className="text-right font-semibold tabular-nums">
                    {preview ? formatMoney(preview.amountDue, preview.currency) : skeleton}
                  </dd>
                </div>
                <div className="flex justify-between gap-4 px-4 py-3">
                  <dt className="text-muted-foreground">Added to your balance now</dt>
                  <dd className="text-right font-semibold tabular-nums">
                    {preview ? `+${preview.added.toLocaleString("en-US")} credits` : skeleton}
                  </dd>
                </div>
              </>
            )}
            <div className="flex justify-between gap-4 px-4 py-3">
              <dt className="text-muted-foreground">{renewsOn ? `From ${renewsOn}` : "From your next renewal"}</dt>
              <dd className="text-right font-semibold tabular-nums">{formatMoney(price * 100, "usd")} a month</dd>
            </div>
          </dl>
          <p className="mx-6 mt-3 text-[13px] text-muted-foreground">
            Your balance resets to {credits.toLocaleString("en-US")} each month. Unused credits don&apos;t roll over.
          </p>
        </>
      )}

      {error ? (
        <div className="mx-6">
          <InlineError>{error}</InlineError>
        </div>
      ) : null}

      <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border bg-surface px-6 py-4 sm:flex-row sm:justify-end">
        <button type="button" onClick={close} disabled={busy || redirecting} className={`${btnSecondary} w-full sm:w-auto`}>
          Not now
        </button>
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={busy || redirecting || loading}
          aria-busy={busy || undefined}
          className={`${btnDark} w-full sm:w-auto sm:min-w-56`}
        >
          {busy ? (
            <>
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Upgrading…
            </>
          ) : preview && !failed ? (
            `Pay ${formatMoney(preview.amountDue, preview.currency)} and upgrade`
          ) : (
            "Upgrade and pay the difference"
          )}
        </button>
      </div>
    </dialog>
  );
}
