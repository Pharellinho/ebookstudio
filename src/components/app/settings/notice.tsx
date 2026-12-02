import type { ReactNode } from "react";
import { X, type LucideIcon } from "lucide-react";
import { FOCUS } from "@/components/app/settings/ui";

const TONE = {
  success: { box: "bg-primary-soft", body: "text-foreground/80", icon: "text-foreground" },
  info: { box: "border border-border bg-surface", body: "text-muted-foreground", icon: "text-foreground" },
  danger: { box: "border border-destructive/30 bg-destructive/5", body: "text-muted-foreground", icon: "text-destructive" },
} as const;

/** A message at the top of a tab. At most one per panel. */
export function Notice({
  tone,
  icon: Icon,
  iconClassName = "",
  title,
  children,
  action,
  onDismiss,
}: {
  tone: keyof typeof TONE;
  icon: LucideIcon;
  iconClassName?: string;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
}) {
  const style = TONE[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-start sm:gap-4 sm:p-5 ${style.box}`}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <Icon className={`mt-0.5 size-5 shrink-0 ${style.icon} ${iconClassName}`} aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{title}</p>
          {children ? <p className={`mt-1 text-sm leading-relaxed ${style.body}`}>{children}</p> : null}
        </div>
      </div>
      {action || onDismiss ? (
        <div className="flex items-center gap-2 pl-8 sm:pl-0">
          {action ? <div className="w-full sm:w-auto [&>*]:w-full sm:[&>*]:w-auto">{action}</div> : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss"
              className={`grid size-8 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-foreground/5 ${FOCUS}`}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
