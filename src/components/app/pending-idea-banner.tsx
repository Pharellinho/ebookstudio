"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import { clearHandoffIdea, peekHandoffIdea } from "@/lib/idea-handoff";

/**
 * Someone who already had an account typed an idea on the landing, then
 * logged in instead of signing up: they land here, not on Scribe. Show the
 * idea they brought so it is not silently lost. The text never leaves the
 * browser; Scribe takes it from sessionStorage as usual.
 */
export function PendingIdeaBanner() {
  /* Read from sessionStorage in the browser only; the server renders nothing. */
  const stored = useSyncExternalStore(
    () => () => {},
    () => peekHandoffIdea(),
    () => null,
  );
  const [dismissed, setDismissed] = useState(false);
  const idea = dismissed ? null : stored;

  if (!idea) return null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm"
    >
      <p className="min-w-0 flex-1">
        <span className="font-semibold">Your idea is waiting:</span>{" "}
        <span className="italic text-muted-foreground line-clamp-1">{idea}</span>
      </p>
      <div className="flex items-center gap-2">
        <Link
          href="/create"
          className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
        >
          Write this book
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
        <button
          type="button"
          aria-label="Dismiss this idea"
          onClick={() => {
            clearHandoffIdea();
            setDismissed(true);
          }}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
