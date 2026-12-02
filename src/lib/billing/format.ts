/**
 * Dates, money and credit counts as the Settings page writes them. Pure and
 * safe in client components. Dates are read in UTC so the server render and
 * the browser agree on the day.
 */

function toDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = typeof value === "number" ? new Date(value * 1000) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "14 Jan 2027", or "14 Jan" with `short`. Accepts an ISO date or Unix seconds. */
export function formatDate(
  value: string | number | null | undefined,
  options: { short?: boolean } = {},
): string | null {
  const date = toDate(value);
  if (!date) return null;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(options.short ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}

/** "14 Dec 2026, 09:12 UTC", for a title attribute. */
export function formatDateTime(value: string | null | undefined): string | null {
  const date = toDate(value);
  if (!date) return null;
  const day = formatDate(value);
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return `${day}, ${time} UTC`;
}

/** "$39.00" from cents. */
export function formatMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

/** "1,500". */
export function formatCredits(n: number): string {
  return n.toLocaleString("en-US");
}

const DAY_MS = 86_400_000;

/** "Today", "Yesterday", "3 days ago", then "14 Dec". Calendar days, UTC. */
export function relativeDay(iso: string, now: Date = new Date()): string {
  const date = toDate(iso);
  if (!date) return "";
  const startOf = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((startOf(now) - startOf(date)) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return formatDate(iso, { short: true }) ?? "";
}

/** Hours from now until an ISO date (negative once past), or null. */
export function hoursUntil(iso: string | null | undefined, now: Date = new Date()): number | null {
  const date = toDate(iso);
  if (!date) return null;
  return (date.getTime() - now.getTime()) / 3_600_000;
}

/** "December 2026". */
export function monthLabel(iso: string): string {
  const date = toDate(iso);
  if (!date) return "";
  return date.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** "Nov 2026", for "Member since". */
export function monthYear(value: string | number | null | undefined): string | null {
  const date = typeof value === "number" ? new Date(value) : toDate(value);
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
}
