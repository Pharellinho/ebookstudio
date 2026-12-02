import { formats } from "@/lib/content";

/**
 * Plans and credits, as the app and Stripe both know them. Safe to import
 * from client components: no secret, no SDK.
 *
 * One paid plan, Pro, sold in six monthly tiers. Every tier opens the same
 * features; only the credits granted each paid cycle change. Credits do not
 * roll over: each new paid cycle resets the balance to the tier's amount.
 *
 * A Stripe price is found by its `lookup_key` (`pro_300_monthly` …), so the
 * same key names the same price in test mode and in live mode.
 */

export type PlanId = "free" | "pro";
export type PaidPlanId = Exclude<PlanId, "free">;

export const PLAN_NAMES: Record<PlanId, string> = {
  free: "Free",
  pro: "Pro",
};

export type CreditTier = { credits: number; price: number };

/** Monthly price in US dollars → credits granted each paid cycle. */
export const CREDIT_TIERS: readonly CreditTier[] = [
  { credits: 300, price: 29 },
  { credits: 500, price: 39 },
  { credits: 750, price: 49 },
  { credits: 1000, price: 59 },
  { credits: 1500, price: 79 },
  { credits: 2000, price: 99 },
] as const;

/** The tier shown first everywhere: $29/mo for 300 credits. */
export const DEFAULT_TIER = CREDIT_TIERS[0];

export function tierFor(credits: unknown): CreditTier | null {
  const n = typeof credits === "string" ? Number(credits) : credits;
  return CREDIT_TIERS.find((tier) => tier.credits === n) ?? null;
}

export type PriceKey = `pro_${number}_monthly`;

export function priceKeyForTier(tier: CreditTier): PriceKey {
  return `pro_${tier.credits}_monthly`;
}

export function tierFromPriceKey(key: string | null | undefined): CreditTier | null {
  const match = key?.match(/^pro_(\d+)_monthly$/);
  return match ? tierFor(Number(match[1])) : null;
}

export function isPaidPlan(value: unknown): value is PaidPlanId {
  return value === "pro";
}

export function isPlanId(value: unknown): value is PlanId {
  return value === "free" || isPaidPlan(value);
}

/* What each plan may do. The free account writes and reads one ebook in
   full; files, the coloring studio and further books come with Pro. */
export function planAllowsExport(plan: PlanId): boolean {
  return plan === "pro";
}

export function planAllowsColoring(plan: PlanId): boolean {
  return plan === "pro";
}

/**
 * Credits per action. Book generation follows the public price list kept
 * with each format in src/lib/content.ts (one source for the app and the
 * pricing pages). The
 * three values marked PROPOSED have no public price yet and wait for
 * Pharell's validation (see the cost study in the hand-off notes).
 */
export const BOOK_CREDITS: Record<string, number> = Object.fromEntries(
  formats.filter((format) => format.slug !== "coloring-book").map((format) => [format.slug, format.credits]),
);

/** PROPOSED: a coloring book (plan + every page drawn once + its cover). */
export const COLORING_BOOK_CREDITS =
  formats.find((format) => format.slug === "coloring-book")?.credits ?? 40;
/** PROPOSED: one extra run of three covers, after the free welcome cover. */
export const COVER_RUN_CREDITS = 15;
/** PROPOSED: rewriting a single chapter (no screen offers it yet). */
export const CHAPTER_REWRITE_CREDITS = 3;

/** Credits a new book of this format costs on Pro, or null if unknown. */
export function creditsForNewBook(formatSlug: string): number | null {
  if (formatSlug === "coloring-book") return COLORING_BOOK_CREDITS;
  return BOOK_CREDITS[formatSlug] ?? null;
}

/** The smallest tier that holds at least this many credits, for the upgrade offer. */
export function tierCovering(credits: number): CreditTier | null {
  return CREDIT_TIERS.find((tier) => tier.credits >= credits) ?? null;
}
