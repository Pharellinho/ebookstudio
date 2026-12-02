import type { ReactNode } from "react";
import { Info } from "lucide-react";

/**
 * One self-contained section of Settings: a title, a body and an optional
 * footer strip for a helper sentence and an action. Server-safe.
 */
export function SettingsCard({
  id,
  title,
  description,
  children,
  footer,
  footerAction,
  flush = false,
  tone = "default",
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Helper text on the left of the footer. */
  footer?: ReactNode;
  /** Action on the right of the footer (full width on phones). */
  footerAction?: ReactNode;
  /** No body padding, for row lists that run edge to edge. */
  flush?: boolean;
  tone?: "default" | "danger";
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={`scroll-mt-6 overflow-hidden rounded-2xl border bg-background shadow-sm ${
        tone === "danger" ? "border-destructive/30" : "border-border"
      }`}
    >
      <div className="px-5 pt-5 sm:px-6 sm:pt-6">
        <h2 id={`${id}-title`} tabIndex={-1} className="font-display text-base font-bold tracking-tight focus:outline-none">
          {title}
        </h2>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children !== undefined && children !== null ? (
        <div className={flush ? "mt-4 border-t border-border" : "px-5 pb-5 pt-4 sm:px-6 sm:pb-6"}>{children}</div>
      ) : (
        <div className="pb-5 sm:pb-6" />
      )}
      {footer || footerAction ? (
        <div className="flex flex-col gap-3 border-t border-border bg-surface px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          {footer ? <div className="text-[13px] text-muted-foreground">{footer}</div> : <span aria-hidden="true" />}
          {footerAction ? <div className="w-full shrink-0 sm:w-auto [&>*]:w-full sm:[&>*]:w-auto">{footerAction}</div> : null}
        </div>
      ) : null}
    </section>
  );
}

/** A label/value row inside a flush card body (list: divide-y divide-border). */
export function Row({ label, children, action }: { label: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-6">
      <div className="min-w-0">
        <p className="text-sm font-semibold">{label}</p>
        <div className="text-sm text-muted-foreground">{children}</div>
      </div>
      {action ? <div className="self-start sm:self-auto">{action}</div> : null}
    </div>
  );
}

/** An in-card note: context, never an alarm. */
export function InlineNote({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground ${className}`}>
      <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The error under a button. */
export function InlineError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-2 flex items-center gap-2 text-[13px] text-foreground">
      <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden="true" />
      {children}
    </p>
  );
}
