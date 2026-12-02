import type { ReactNode } from "react";

export type ChipTone = "active" | "neutral" | "plain" | "danger" | "pending";

const BG: Record<ChipTone, string> = {
  active: "bg-primary-soft",
  neutral: "bg-muted",
  plain: "bg-muted",
  danger: "bg-destructive/10",
  pending: "bg-muted",
};

const DOT: Record<ChipTone, string | null> = {
  active: "bg-primary",
  neutral: "bg-muted-foreground",
  plain: null,
  danger: "bg-destructive",
  pending: "bg-primary animate-pulse motion-reduce:animate-none",
};

/** A status in words, with an optional coloured dot that is never the only signal. */
export function StatusChip({ tone, children }: { tone: ChipTone; children: ReactNode }) {
  const dot = DOT[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold text-foreground ${BG[tone]}`}
    >
      {dot ? <span className={`size-1.5 rounded-full ${dot}`} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
