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
 * values marked PROPOSED have no public price yet and wait for Pharell's
 * validation (see the cost study in the hand-off notes).
 */
export const BOOK_CREDITS: Record<string, number> = Object.fromEntries(
  formats.filter((format) => format.slug !== "coloring-book").map((format) => [format.slug, format.credits]),
);

/** PROPOSED: a coloring book (plan + every page drawn once + its cover). */
export const COLORING_BOOK_CREDITS =
  formats.find((format) => format.slug === "coloring-book")?.credits ?? 40;
/** PROPOSED: one extra run of three covers, after the free welcome cover. */
export const COVER_RUN_CREDITS = 15;
/** Regenerating a single chapter in the studio (owner, 2 Dec 2026). Pro only. */
export const CHAPTER_REWRITE_CREDITS = 5;

/**
 * Regenerating a whole finished ebook from the same outline: about half the
 * price of the book, kept with each format in src/lib/content.ts. Coloring
 * books are redrawn page by page instead and have no entry here.
 */
export const REGEN_CREDITS: Record<string, number> = Object.fromEntries(
  formats.filter((format) => format.slug !== "coloring-book").map((format) => [format.slug, format.regenCredits]),
);

/** Credits a whole-book regeneration of this format costs on Pro, or null when it cannot be regenerated. */
export function creditsForRegeneration(formatSlug: string): number | null {
  return REGEN_CREDITS[formatSlug] ?? null;
}

/** Credits a new book of this format costs on Pro, or null if unknown. */
export function creditsForNewBook(formatSlug: string): number | null {
  if (formatSlug === "coloring-book") return COLORING_BOOK_CREDITS;
  return BOOK_CREDITS[formatSlug] ?? null;
}

/** The smallest tier that holds at least this many credits, for the upgrade offer. */
export function tierCovering(credits: number): CreditTier | null {
  return CREDIT_TIERS.find((tier) => tier.credits >= credits) ?? null;
}

/* ── What credits buy, in words a customer can use ─────────────────────── */

function formatBySlug(slug: string) {
  return formats.find((format) => format.slug === slug) ?? null;
}

/** Credits of one How-To Guide: the yardstick the tiers are explained with. */
export const GUIDE_CREDITS = formatBySlug("how-to-guide")?.credits ?? 35;

export type CreditUse = { slug: string; name: string; credits: number; count: number };

/**
 * How many of each thing a balance pays for, one kind at a time: every
 * format by price (cheapest first, ties in content.ts order), then an extra
 * cover run and a chapter regeneration.
 */
export function whatCreditsBuy(balance: number): CreditUse[] {
  const safe = Math.max(0, Math.floor(balance));
  const books = formats
    .map((format, index) => ({ format, index }))
    .sort((a, b) => a.format.credits - b.format.credits || a.index - b.index)
    .map(({ format }) => ({
      slug: format.slug,
      name: format.name,
      credits: format.credits,
      count: Math.floor(safe / format.credits),
    }));
  return [
    ...books,
    { slug: "cover-run", name: "Extra cover run", credits: COVER_RUN_CREDITS, count: Math.floor(safe / COVER_RUN_CREDITS) },
    {
      slug: "chapter-rewrite",
      name: "Chapter regeneration",
      credits: CHAPTER_REWRITE_CREDITS,
      count: Math.floor(safe / CHAPTER_REWRITE_CREDITS),
    },
  ];
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

export type CreditsContext = {
  /** Where the plan stands: it changes what an empty balance means. */
  state: "active" | "cancelling" | "past_due";
  /** Formatted end of the current period ("14 Jan 2027"), or null. */
  periodEnd: string | null;
  /** Credits of the current tier, to flag a low balance. */
  tierCredits: number | null;
};

/**
 * One sentence that turns a balance into books: "Enough for up to 9
 * How-To Guides or 5 Fiction Novels." `low` is set when the balance is at
 * or under a fifth of the tier, for a " Running low." suffix.
 */
export function creditsTranslation(balance: number, ctx: CreditsContext): { text: string; low: boolean } {
  const n = Math.max(0, Math.floor(balance));
  const low = n > 0 && ctx.tierCredits !== null && n <= ctx.tierCredits * 0.2;
  const lead = formatBySlug("lead-magnet");
  const guide = formatBySlug("how-to-guide");
  const novel = formatBySlug("fiction-novel");
  const smallest = Math.min(...formats.map((format) => format.credits));

  if (n === 0) {
    if (ctx.state === "past_due") return { text: "Credits come back as soon as your payment goes through.", low: false };
    if (ctx.state === "cancelling") {
      return {
        text: ctx.periodEnd
          ? `You've used this month's credits. Pro ends on ${ctx.periodEnd}.`
          : "You've used this month's credits.",
        low: false,
      };
    }
    return {
      text: ctx.periodEnd
        ? `You're out of credits until ${ctx.periodEnd}. Move up a tier to keep writing today.`
        : "You're out of credits until your renewal. Move up a tier to keep writing today.",
      low: false,
    };
  }

  if (novel && guide && n >= novel.credits) {
    return {
      text: `Enough for up to ${plural(Math.floor(n / guide.credits), guide.name)} or ${plural(
        Math.floor(n / novel.credits),
        novel.name,
      )}.`,
      low,
    };
  }
  if (lead && guide && n >= lead.credits) {
    const parts = [
      { count: Math.floor(n / lead.credits), name: lead.name },
      { count: Math.floor(n / guide.credits), name: guide.name },
    ].filter((part) => part.count > 0);
    return { text: `Enough for ${parts.map((part) => plural(part.count, part.name)).join(" or ")}.`, low };
  }
  if (n >= COVER_RUN_CREDITS) {
    return {
      text: `Enough for ${plural(Math.floor(n / COVER_RUN_CREDITS), "extra cover run")}. A new ebook starts at ${smallest} credits.`,
      low,
    };
  }
  const rewrites = Math.floor(n / CHAPTER_REWRITE_CREDITS);
  return {
    text:
      rewrites > 0
        ? `Enough for ${plural(rewrites, "chapter regeneration")}. A new ebook starts at ${smallest} credits.`
        : `Not quite enough for a chapter regeneration. A new ebook starts at ${smallest} credits.`,
    low,
  };
}
