/** Credits left of the month's allowance. Renders nothing without a total. */
export function CreditMeter({
  balance,
  total,
  size = "sm",
  className = "",
}: {
  balance: number;
  total: number | null;
  size?: "sm" | "lg";
  className?: string;
}) {
  if (!total || total <= 0) return null;
  const ratio = Math.min(Math.max(balance / total, 0), 1);
  const pct = balance > 0 ? Math.max(ratio * 100, 2) : 0;
  const fill = balance > 0 && pct <= 20 ? "bg-primary-strong" : "bg-primary";
  const shown = Math.min(Math.max(balance, 0), total);

  return (
    <div
      role="meter"
      aria-label="Credits left this month"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={shown}
      aria-valuetext={`${Math.max(balance, 0).toLocaleString("en-US")} of ${total.toLocaleString("en-US")} credits left`}
      className={`w-full overflow-hidden rounded-full bg-muted ${size === "lg" ? "h-2.5" : "h-1.5"} ${className}`}
    >
      {pct > 0 ? (
        <div
          className={`h-full rounded-full transition-[width] motion-reduce:transition-none ${fill}`}
          style={{ width: `${pct}%` }}
        />
      ) : null}
    </div>
  );
}
