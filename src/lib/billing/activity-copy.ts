import { formatMoney } from "@/lib/billing/format";

/**
 * The words for one credit movement on the Settings page. Pure and safe in
 * client components: the server resolves the book and format names first
 * (see creditActivity in credits.ts), this only turns them into sentences.
 */

export type ActivityReason =
  | "book_created"
  | "cover_run"
  | "book_not_created"
  | "book_deleted_unwritten"
  | "cover_run_not_started"
  | "cover_run_failed"
  | "book_regenerated"
  | "chapter_rewrite"
  | "regen_failed"
  | "regen_cancelled"
  | "chapter_rewrite_failed"
  | "refund"
  | "first_cycle"
  | "cycle_renewal"
  | "tier_upgrade"
  | "renewal_unpaid"
  | "subscription_ended"
  | "payment_refunded"
  | "payment_disputed"
  | (string & {});

/** What the server knows about a movement before it is put into words. */
export type ActivityFacts = {
  reason: ActivityReason;
  delta: number;
  balanceAfter: number;
  /** Set when the book still exists. */
  bookId: string | null;
  bookTitle: string | null;
  formatName: string | null;
  /** Cover run number, for cover rows. */
  run: number | null;
  /** Tier credits, for Pro started and upgrades. */
  tier: number | null;
  /** Chapter number (1-based), for chapter regeneration rows. */
  chapter?: number | null;
  /** Refunded amount in cents and its currency, for payment_refunded rows that recorded it. */
  refunded?: number | null;
  currency?: string | null;
};

/** A title split around the book name, so the page can link the name. */
export type ActivityTitle = { prefix: string; book: string | null; suffix: string };

export type ActivityCopy = { title: ActivityTitle; detail: string };

export type ActivityItem = ActivityFacts & {
  id: string;
  /** ISO date of the movement (the newest one for a merged group). */
  at: string;
  /** "Today", "3 days ago", "14 Dec": computed on the server. */
  relative: string;
  /** "delta" rows show +n / −n; "set" rows show the new balance. */
  display: "delta" | "set";
} & ActivityCopy;

/** Reasons that never show in the list (they move nothing). */
export const HIDDEN_REASONS = new Set(["book_deleted", "refund_expired"]);

/** Reasons that set the balance to a value rather than add or take. */
export const SET_REASONS = new Set([
  "first_cycle",
  "cycle_renewal",
  "renewal_unpaid",
  "subscription_ended",
  "payment_disputed",
]);

function plain(text: string): ActivityTitle {
  return { prefix: text, book: null, suffix: "" };
}

function withBook(prefix: string, title: string | null, fallback: string): ActivityTitle {
  return title ? { prefix, book: title, suffix: "" } : plain(fallback);
}

function article(name: string): string {
  return /^[aeiou]/i.test(name) ? "an" : "a";
}

export function activityCopy(facts: ActivityFacts): ActivityCopy {
  const format = facts.formatName;
  const aFormat = format ? `${article(format)} ${format}` : "a book";
  const credits = Math.abs(facts.delta).toLocaleString("en-US");

  switch (facts.reason) {
    case "book_created":
      return {
        title: withBook("Wrote ", facts.bookTitle, `Wrote ${aFormat}`),
        detail: facts.bookTitle ? (format ?? "Ebook") : `${format ?? "Ebook"} · deleted since`,
      };
    case "cover_run":
      return {
        title: withBook("Cover designs for ", facts.bookTitle, "Cover designs for a deleted book"),
        detail: facts.run ? `Cover set ${facts.run}` : "Cover set",
      };
    case "book_not_created":
      return {
        title: plain(`Refund for ${aFormat} that couldn't start`),
        detail: "Nothing was written, so your credits came back",
      };
    case "book_deleted_unwritten":
      return {
        title: withBook("Refund for ", facts.bookTitle, `Refund for ${aFormat}`),
        detail: "Deleted before any chapter was written",
      };
    case "cover_run_not_started":
      return {
        title: withBook("Refund for covers on ", facts.bookTitle, "Refund for covers"),
        detail: "The cover run didn't start",
      };
    case "cover_run_failed":
      return {
        title: withBook("Refund for covers on ", facts.bookTitle, "Refund for covers"),
        detail: "The cover designs didn't finish",
      };
    case "book_regenerated":
      return {
        title: withBook("Regenerated ", facts.bookTitle, "Regenerated a book"),
        detail: facts.bookTitle ? `${format ?? "Ebook"} · whole book` : `${format ?? "Ebook"} · whole book · deleted since`,
      };
    case "chapter_rewrite":
      return {
        title: withBook("Regenerated a chapter of ", facts.bookTitle, "Regenerated a chapter"),
        detail: facts.chapter ? `Chapter ${facts.chapter}` : "One chapter",
      };
    case "regen_failed":
      return {
        title: withBook("Refund for regenerating ", facts.bookTitle, "Refund for a regeneration"),
        detail: "It didn't finish, so your book was put back as it was",
      };
    case "regen_cancelled":
      return {
        title: withBook("Refund for regenerating ", facts.bookTitle, "Refund for a regeneration"),
        detail: "Cancelled before Scribe started",
      };
    case "chapter_rewrite_failed":
      return {
        title: withBook("Refund for a chapter of ", facts.bookTitle, "Refund for a chapter"),
        detail: "It didn't finish, so the chapter is unchanged",
      };
    case "first_cycle":
      return {
        title: plain("Pro started"),
        detail: `${(facts.tier ?? facts.balanceAfter).toLocaleString("en-US")}-credit tier`,
      };
    case "cycle_renewal": {
      const previous = facts.balanceAfter - facts.delta;
      return {
        title: plain("Monthly reset"),
        detail: previous > 0 ? `${previous.toLocaleString("en-US")} unused credits expired` : "New month",
      };
    }
    case "tier_upgrade":
      return {
        title: plain(facts.tier ? `Upgraded to ${facts.tier.toLocaleString("en-US")} credits` : "Tier upgrade"),
        detail: "Extra credits for the rest of this cycle",
      };
    case "renewal_unpaid":
      return { title: plain("Renewal payment failed"), detail: "Credits come back when the payment goes through" };
    case "subscription_ended":
      return { title: plain("Pro ended"), detail: "Unused credits expired" };
    case "payment_refunded":
      return {
        title: plain("Payment refunded"),
        detail:
          facts.refunded && facts.refunded > 0
            ? `${formatMoney(facts.refunded, facts.currency || "usd")} refund · credits bought with it were removed`
            : "Credits bought with the refunded payment were removed",
      };
    case "payment_disputed":
      return { title: plain("Payment disputed"), detail: "Credits are on hold while your bank reviews the payment" };
    default:
      return facts.delta > 0
        ? { title: plain("Refund"), detail: "Credits returned" }
        : { title: plain("Credits used"), detail: `${credits} credits` };
  }
}

/** The title as one plain string, with the book name in curly quotes. */
export function titleText(title: ActivityTitle): string {
  return `${title.prefix}${title.book ? `“${title.book}”` : ""}${title.suffix}`;
}
