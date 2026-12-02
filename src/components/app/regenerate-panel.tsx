"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Loader2, Lock, RefreshCw, X } from "lucide-react";
import { DEFAULT_TIER } from "@/lib/billing/plans";
import { REWRITE_INSTRUCTION_MAX } from "@/lib/generation/prompts";

export type RegeneratePanelProps =
  | {
      kind: "chapter";
      chapterTitle: string;
      hasPrevious: boolean;
      cost: number;
      balance: number;
      busy: boolean;
      error: string | null;
      onConfirm: (instruction: string) => void;
      onClose: () => void;
    }
  | {
      kind: "book";
      total: number;
      hasPrevious: boolean;
      cost: number;
      balance: number;
      busy: boolean;
      error: string | null;
      onConfirm: () => void;
      onClose: () => void;
    }
  | { kind: "upsell"; onClose: () => void };

/**
 * The step before a paid regeneration: what happens, what it costs and what
 * the balance will be, then one button. A bottom sheet on a phone, a centred
 * panel on a larger screen. The free plan gets the Pro offer instead, with
 * no call to the server.
 */
export function RegeneratePanel(props: RegeneratePanelProps) {
  const { onClose } = props;
  const [instruction, setInstruction] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const busy = props.kind !== "upsell" && props.busy;

  // Focus inside the panel once, when it opens.
  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, busy]);

  const heading =
    props.kind === "upsell"
      ? "Regenerating comes with Pro."
      : props.kind === "chapter"
        ? `Regenerate “${props.chapterTitle}”?`
        : "Regenerate the whole book?";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/30 sm:items-center sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="regen-panel-title"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-border bg-background p-5 shadow-lg sm:rounded-3xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="regen-panel-title" className="font-display text-lg font-bold">
            {heading}
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {props.kind === "upsell" ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              With Pro, Scribe can write any chapter again, or the whole book, from the same outline. Your
              current text is kept, so you can always switch back.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <Link
                href={`/upgrade?credits=${DEFAULT_TIER.credits}`}
                prefetch={false}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong sm:w-auto"
              >
                Get Pro · ${DEFAULT_TIER.price}/mo
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="size-3" aria-hidden="true" />
                Editing the text yourself is always free.
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="mt-2 space-y-2 text-sm text-muted-foreground">
              {props.kind === "chapter" ? (
                <p>
                  Scribe writes this chapter again from its outline. Your current text is kept: you can switch
                  back to it.
                </p>
              ) : (
                <>
                  <p>
                    Scribe rewrites all {props.total} chapters from the same outline. Your title, cover and theme
                    stay. Each chapter&apos;s current text is kept so you can switch back. Editing and exports
                    pause until it&apos;s done (about {Math.max(1, props.total)}{" "}
                    {Math.max(1, props.total) === 1 ? "minute" : "minutes"}).
                  </p>
                  <p>
                    If you cancel once Scribe has started, chapters already rewritten keep their new text and the
                    credits are not returned. If Scribe fails, everything is put back and refunded.
                  </p>
                </>
              )}
              {props.hasPrevious ? (
                <p>The earlier version you could switch back to will be replaced by your current text.</p>
              ) : null}
            </div>

            {props.kind === "chapter" ? (
              <label className="mt-4 block">
                <span className="text-xs font-semibold">Anything to change? (optional)</span>
                <textarea
                  rows={3}
                  maxLength={REWRITE_INSTRUCTION_MAX}
                  value={instruction}
                  disabled={busy}
                  onChange={(event) => setInstruction(event.target.value)}
                  placeholder="e.g. more concrete examples, a warmer tone"
                  className="mt-1.5 w-full resize-none rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground"
                />
                <span className="block text-right text-[11px] text-muted-foreground">
                  {instruction.length}/{REWRITE_INSTRUCTION_MAX}
                </span>
              </label>
            ) : null}

            <div className="mt-4 rounded-2xl border border-border bg-surface-warm px-4 py-3 text-sm">
              <p>
                Cost: <span className="font-bold">{props.cost} credits</span> · Your balance:{" "}
                <span className="font-bold tabular-nums">
                  {props.balance.toLocaleString("en-US")}
                  {props.balance >= props.cost
                    ? ` → ${(props.balance - props.cost).toLocaleString("en-US")}`
                    : ""}
                </span>
              </p>
              {props.balance < props.cost ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  You need {props.cost} credits and have {props.balance.toLocaleString("en-US")}.{" "}
                  <a
                    href="/account?tab=plan#change-tier"
                    className="font-semibold text-foreground underline underline-offset-4"
                  >
                    Move up a tier
                  </a>
                </p>
              ) : null}
            </div>

            {props.error ? (
              <p role="alert" className="mt-3 text-sm font-medium text-destructive">
                {props.error}
              </p>
            ) : null}

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="inline-flex w-full cursor-pointer items-center justify-center rounded-full border border-border bg-background px-5 py-2.5 text-sm font-semibold hover:border-foreground disabled:opacity-60 sm:w-auto"
              >
                Keep my text
              </button>
              <button
                type="button"
                disabled={busy || props.balance < props.cost}
                onClick={() =>
                  props.kind === "chapter" ? props.onConfirm(instruction.trim()) : props.onConfirm()
                }
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong disabled:opacity-60 sm:w-auto"
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="size-4" aria-hidden="true" />
                )}
                Regenerate · {props.cost} credits
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
