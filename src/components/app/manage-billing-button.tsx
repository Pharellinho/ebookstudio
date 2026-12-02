"use client";

import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { InlineError } from "@/components/app/settings/settings-card";
import { actionItem, btnPrimary, btnSecondary, btnSmall, textLink } from "@/components/app/settings/ui";

const MESSAGES: Record<string, string> = {
  billing_not_configured: "Billing isn't set up in this environment.",
  no_customer: "No billing account yet. It's created when you upgrade.",
  no_subscription: "There's no active plan to change.",
  rate_limited: "Too many attempts. Try again in a few minutes.",
};

const VARIANTS = {
  primary: `${btnPrimary} ${actionItem}`,
  secondary: `${btnSecondary} ${actionItem}`,
  small: btnSmall,
  link: `${textLink} inline-flex items-center gap-1.5 disabled:cursor-wait`,
} as const;

/**
 * Opens Stripe's billing portal: invoices, card, billing details and
 * cancellation. With a `flow` it lands straight on that task.
 */
export function ManageBillingButton({
  label = "Manage billing",
  flow,
  variant = "secondary",
  icon,
}: {
  label?: string;
  flow?: "payment_method_update" | "subscription_cancel";
  variant?: keyof typeof VARIANTS;
  /** Optional trailing icon (an arrow for links). */
  icon?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(flow ? { flow } : {}),
      });
      const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !json?.url) throw new Error(json?.error ?? "portal_failed");
      window.location.assign(json.url);
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      setError(MESSAGES[code] ?? "Couldn't open the billing portal. Try again in a minute.");
      setBusy(false);
    }
  }

  const Wrapper = variant === "link" ? "span" : "div";
  return (
    <Wrapper className={variant === "link" ? "inline" : variant === "small" ? "inline-block" : "w-full sm:w-auto"}>
      <button
        type="button"
        onClick={() => void open()}
        disabled={busy}
        aria-busy={busy || undefined}
        className={VARIANTS[variant]}
      >
        {busy && variant !== "link" ? (
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : null}
        <span className="inline-grid">
          {/* Both labels share one grid cell, so swapping them never shifts the layout. */}
          <span className={`[grid-area:1/1] ${busy ? "invisible" : ""}`}>{label}</span>
          <span className={`[grid-area:1/1] ${busy ? "" : "invisible"}`} aria-hidden={!busy}>
            Opening…
          </span>
        </span>
        {icon && !busy ? icon : null}
      </button>
      {error ? (
        variant === "link" ? (
          /* A link can sit inside a sentence (<p>): no block element here. */
          <span role="alert" className="mt-2 flex items-center gap-2 text-[13px] text-foreground">
            <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
            {error}
          </span>
        ) : (
          <InlineError>{error}</InlineError>
        )
      ) : null}
    </Wrapper>
  );
}
