"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { InlineError } from "@/components/app/settings/settings-card";
import { useSettings } from "@/components/app/settings/settings-tabs";
import { actionItem, btnPrimary, btnSecondary } from "@/components/app/settings/ui";

const MESSAGES: Record<string, string> = {
  subscription_ended: "Your plan has already ended. Pick a tier below to start Pro again.",
  rate_limited: "Too many attempts. Try again in a few minutes.",
  billing_not_configured: "Billing isn't set up in this environment.",
  billing_unavailable: "We couldn't reach your plan just now. Try again in a minute.",
};

/** Takes back a pending cancellation: Pro keeps renewing, nothing is charged today. */
export function ResumeButton({
  variant = "primary",
  renewsOn,
}: {
  variant?: "primary" | "secondary";
  /** Formatted renewal date, for the confirmation. */
  renewsOn: string | null;
}) {
  const router = useRouter();
  const { setFlash } = useSettings();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resume() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/resume", { method: "POST" });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "resume_failed");
      setFlash({
        title: "Pro is back on.",
        body: renewsOn
          ? `Your plan renews on ${renewsOn}. Nothing was charged today.`
          : "Your plan renews as usual. Nothing was charged today.",
      });
      router.refresh();
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setError(MESSAGES[code] ?? "We couldn't resume your plan. Nothing was charged. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full sm:w-auto">
      <button
        type="button"
        onClick={() => void resume()}
        disabled={busy}
        aria-busy={busy || undefined}
        className={`${variant === "primary" ? btnPrimary : btnSecondary} ${actionItem} min-w-36`}
      >
        {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
        {busy ? "Resuming…" : "Resume Pro"}
      </button>
      {error ? <InlineError>{error}</InlineError> : null}
    </div>
  );
}
