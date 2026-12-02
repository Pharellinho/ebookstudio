import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { formats } from "@/lib/content";
import {
  activityCopy,
  HIDDEN_REASONS,
  SET_REASONS,
  type ActivityFacts,
  type ActivityItem,
} from "@/lib/billing/activity-copy";
import { relativeDay } from "@/lib/billing/format";

/**
 * Every credit movement goes through one of the database functions of
 * migration 0016. They lock the account's row and refuse to apply the same
 * `op` twice, so a double click, a retried request or a redelivered Stripe
 * event can never move credits a second time.
 *
 * Op keys used across the app:
 *   book:<userId>:<requestId>        creating a book (ebook or coloring)
 *   cover:<bookId>:<run>             one extra run of covers
 *   regen:<bookId>:<requestId>       regenerating a whole book (migration 0018)
 *   rewrite:<bookId>:<chapterId>:<requestId>
 *                                    regenerating one chapter (migration 0018)
 *   invoice:<invoiceId>              a paid cycle: balance reset to the tier
 *   unpaid:<invoiceId>               a renewal that failed: balance to 0
 *   sub_end:<subscriptionId>         the subscription ended: balance to 0
 *   chargeback:<chargeId>            a refunded payment: its credits removed
 *
 * A refund row is "refund:<spend op>"; a deleted paid book (or a deleted
 * book whose regeneration was paid) leaves "deleted:<spend op>" at 0.
 * Regeneration ops are spent and refunded only inside the database
 * functions of migration 0018, never with spendCredits from the app.
 */

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export type SpendResult = { ok: boolean; balance: number; replayed: boolean };

/** Takes credits if the balance allows it. ok=false: not enough credits. */
export async function spendCredits(input: {
  userId: string;
  amount: number;
  op: string;
  reason: string;
  meta?: Record<string, unknown>;
}): Promise<SpendResult> {
  const { data, error } = await admin().rpc("spend_credits", {
    p_user: input.userId,
    p_amount: input.amount,
    p_op: input.op,
    p_reason: input.reason,
    p_meta: input.meta ?? null,
  });
  if (error) throw new Error(`spend_credits: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as { ok: boolean; balance: number; replayed: boolean } | null;
  if (!row) throw new Error("spend_credits: no result");
  return { ok: row.ok, balance: row.balance, replayed: row.replayed };
}

/**
 * Gives back what the spend `op` took, and returns how many credits that
 * was (0 when nothing: already refunded, never spent, or expired with a
 * cycle reset since). Safe to call twice.
 */
export async function refundCredits(userId: string, op: string, reason = "refund"): Promise<number> {
  const { data, error } = await admin().rpc("refund_credits", { p_user: userId, p_op: op, p_reason: reason });
  if (error) throw new Error(`refund_credits: ${error.message}`);
  return Number(data ?? 0);
}

/** Sets the balance to an exact value (a paid cycle, the end of a plan). */
export async function setCredits(input: {
  userId: string;
  balance: number;
  op: string;
  reason: string;
  meta?: Record<string, unknown>;
}): Promise<number> {
  const { data, error } = await admin().rpc("set_credits", {
    p_user: input.userId,
    p_balance: input.balance,
    p_op: input.op,
    p_reason: input.reason,
    p_meta: input.meta ?? null,
  });
  if (error) throw new Error(`set_credits: ${error.message}`);
  return Number(data ?? 0);
}

/** Adds (or removes, never below 0) a number of credits. */
export async function adjustCredits(input: {
  userId: string;
  amount: number;
  op: string;
  reason: string;
  meta?: Record<string, unknown>;
}): Promise<number> {
  const { data, error } = await admin().rpc("adjust_credits", {
    p_user: input.userId,
    p_amount: input.amount,
    p_op: input.op,
    p_reason: input.reason,
    p_meta: input.meta ?? null,
  });
  if (error) throw new Error(`adjust_credits: ${error.message}`);
  return Number(data ?? 0);
}

/** Claims the account's one free book for this request. True once per account (and for that request's retries). */
export type FreeBookClaim = "claimed" | "held" | "used";

export async function claimFreeBook(userId: string, requestId: string): Promise<FreeBookClaim> {
  const { data, error } = await admin().rpc("claim_free_book", { p_user: userId, p_request: requestId });
  if (error) throw new Error(`claim_free_book: ${error.message}`);
  return data === "claimed" || data === "held" ? data : "used";
}

/**
 * Marks a paid book as deleted with its charge kept (something was made).
 * A later replay of its request then knows the payment was used, rather
 * than a spend whose book was never created.
 */
export async function markPaidBookDeleted(userId: string, op: string): Promise<void> {
  await adjustCredits({ userId, amount: 0, op: `deleted:${op}`, reason: "book_deleted" }).catch((error) =>
    console.error("mark deleted failed", error),
  );
}

/** When the spend `op` was made, or null if it never was. */
export async function spentAt(op: string): Promise<number | null> {
  const { data } = await admin().from("credit_ledger").select("created_at").eq("op_key", op).maybeSingle();
  const at = data?.created_at ? Date.parse(data.created_at as string) : NaN;
  return Number.isFinite(at) ? at : null;
}

/** When the account's free book was claimed, or null. */
export async function freeBookClaimedAt(userId: string): Promise<number | null> {
  const { data } = await admin().from("profiles").select("free_book_claimed_at").eq("id", userId).maybeSingle();
  const at = data?.free_book_claimed_at ? Date.parse(data.free_book_claimed_at as string) : NaN;
  return Number.isFinite(at) ? at : null;
}

/** Whether a paid book under this op was deleted (see markPaidBookDeleted). */
export async function paidBookWasDeleted(op: string): Promise<boolean> {
  const { data } = await admin().from("credit_ledger").select("id").eq("op_key", `deleted:${op}`).maybeSingle();
  return Boolean(data);
}

/** Once the free book exists, its request can no longer claim it again (even after the book is deleted). */
export async function sealFreeBook(userId: string, requestId: string): Promise<void> {
  // Tried twice: an unsealed claim is the one thing that could let a
  // deleted free book's request claim again.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await admin()
      .from("profiles")
      .update({ free_book_request: `done:${requestId}` })
      .eq("id", userId)
      .eq("free_book_request", requestId);
    if (!error) return;
    console.error("seal_free_book", error.message);
  }
}

/** Gives the free book back when its creation failed before any book existed. */
export async function releaseFreeBook(userId: string, requestId: string): Promise<void> {
  const { error } = await admin().rpc("release_free_book", { p_user: userId, p_request: requestId });
  if (error) throw new Error(`release_free_book: ${error.message}`);
}

export type LedgerRow = {
  delta: number;
  balance_after: number;
  reason: string;
  created_at: string;
};

/**
 * The credits a paid invoice put in the account: what an upgrade added, or
 * the allowance a cycle set. Null when the ledger never applied it.
 */
export async function creditsBoughtByInvoice(userId: string, invoiceId: string): Promise<number | null> {
  const { data, error } = await admin()
    .from("credit_ledger")
    .select("op_key, delta, balance_after")
    .eq("user_id", userId)
    .in("op_key", [`invoice:${invoiceId}`, `upgrade:${invoiceId}`])
    .limit(1);
  const row = (data?.[0] ?? null) as { op_key: string; delta: number; balance_after: number } | null;
  if (error || !row) return null;
  return row.op_key.startsWith("upgrade:") ? Math.max(row.delta, 0) : Math.max(row.balance_after, 0);
}

/** Credits already taken back for refunds of this charge (each partial refund is its own row). */
export async function creditsTakenForCharge(userId: string, chargeId: string): Promise<number> {
  const { data, error } = await admin()
    .from("credit_ledger")
    .select("delta")
    .eq("user_id", userId)
    .like("op_key", `chargeback:${chargeId}%`);
  if (error) throw new Error(`credits_taken_for_charge: ${error.message}`);
  return ((data ?? []) as { delta: number }[]).reduce((sum, row) => sum + Math.max(-row.delta, 0), 0);
}

/** The latest movements, for the account page. */
export async function recentLedger(userId: string, limit = 8): Promise<LedgerRow[]> {
  const { data, error } = await admin()
    .from("credit_ledger")
    .select("delta, balance_after, reason, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data as LedgerRow[]) ?? [];
}

type ActivityRow = {
  id: string;
  op_key: string;
  reason: string;
  delta: number;
  balance_after: number;
  meta: Record<string, unknown> | null;
  created_at: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The spend a refund or deletion row points back to ("book:…", "cover:…"). */
function spendOpOf(opKey: string): string {
  if (opKey.startsWith("refund:")) return opKey.slice("refund:".length);
  if (opKey.startsWith("deleted:")) return opKey.slice("deleted:".length);
  return opKey;
}

function chargeOf(opKey: string): string {
  return opKey.split(":")[1] ?? opKey;
}

function formatName(slug: unknown): string | null {
  return typeof slug === "string" ? (formats.find((format) => format.slug === slug)?.name ?? null) : null;
}

function numberOr(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/**
 * The credit history in words, newest first, for the Settings page: each
 * movement with the book it went to (when that book still exists) and the
 * format it was for. Rows that move nothing are left out, and the partial
 * refunds of one payment are merged into one line. THROWS on a database
 * error, so the page can say "couldn't load" instead of "no activity".
 */
export async function creditActivity(
  userId: string,
  options: { limit?: number; currentTier?: number | null } = {},
): Promise<ActivityItem[]> {
  const limit = options.limit ?? 50;
  const db = admin();
  const { data, error } = await db
    .from("credit_ledger")
    .select("id, op_key, reason, delta, balance_after, meta, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(Math.min(limit * 3, 200));
  if (error) throw new Error(`credit_activity: ${error.message}`);

  /* Hidden rows out, then consecutive refunds of one payment merged. */
  const rows: ActivityRow[] = [];
  for (const row of (data ?? []) as ActivityRow[]) {
    if (row.delta === 0 || HIDDEN_REASONS.has(row.reason)) continue;
    const last = rows[rows.length - 1];
    if (
      row.reason === "payment_refunded" &&
      last?.reason === "payment_refunded" &&
      chargeOf(last.op_key) === chargeOf(row.op_key)
    ) {
      // Rows come newest first: the merged row keeps the newest date and balance.
      rows[rows.length - 1] = { ...last, delta: last.delta + row.delta };
      continue;
    }
    rows.push(row);
  }

  /* The books and original spends the rows point to, in at most three reads. */
  const bookOps = new Set<string>();
  const coverBookIds = new Set<string>();
  const refundSpendOps = new Set<string>();
  for (const row of rows) {
    const spend = spendOpOf(row.op_key);
    if (spend.startsWith("book:")) bookOps.add(spend);
    /* Covers and regenerations name their book by id. */
    if (spend.startsWith("cover:") || spend.startsWith("regen:") || spend.startsWith("rewrite:")) {
      const bookId = spend.split(":")[1];
      if (bookId && UUID.test(bookId)) coverBookIds.add(bookId);
    }
    if (row.op_key.startsWith("refund:")) refundSpendOps.add(spend);
  }

  type BookRow = { id: string; title: string | null; format_slug: string | null; credit_op: string | null };
  const [byOp, byId, spends] = await Promise.all([
    bookOps.size
      ? db.from("books").select("id, title, format_slug, credit_op").eq("user_id", userId).in("credit_op", [...bookOps])
      : null,
    coverBookIds.size
      ? db.from("books").select("id, title, format_slug, credit_op").eq("user_id", userId).in("id", [...coverBookIds])
      : null,
    refundSpendOps.size
      ? db.from("credit_ledger").select("op_key, meta").eq("user_id", userId).in("op_key", [...refundSpendOps])
      : null,
  ]);
  for (const result of [byOp, byId, spends]) {
    if (result?.error) throw new Error(`credit_activity: ${result.error.message}`);
  }
  const booksByOp = new Map<string, BookRow>();
  const booksById = new Map<string, BookRow>();
  for (const book of ((byOp?.data ?? []) as BookRow[])) if (book.credit_op) booksByOp.set(book.credit_op, book);
  for (const book of ((byId?.data ?? []) as BookRow[])) booksById.set(book.id, book);
  const spendMeta = new Map<string, Record<string, unknown>>();
  for (const spend of ((spends?.data ?? []) as { op_key: string; meta: Record<string, unknown> | null }[])) {
    if (spend.meta) spendMeta.set(spend.op_key, spend.meta);
  }

  const now = new Date();
  let upgradeSeen = false;
  return rows.slice(0, limit).map((row) => {
    const spend = spendOpOf(row.op_key);
    const meta = row.meta ?? (row.op_key.startsWith("refund:") ? spendMeta.get(spend) ?? null : null);
    const book = spend.startsWith("book:")
      ? booksByOp.get(spend) ?? null
      : spend.startsWith("cover:") || spend.startsWith("regen:") || spend.startsWith("rewrite:")
        ? booksById.get(spend.split(":")[1] ?? "") ?? null
        : null;

    let tier = numberOr(meta?.tier);
    /* An upgrade row does not record its tier: only the latest one can be
       named, from the tier the account is on now. */
    if (row.reason === "tier_upgrade") {
      tier = !upgradeSeen && options.currentTier ? options.currentTier : null;
      upgradeSeen = true;
    }

    const facts: ActivityFacts = {
      reason: row.reason,
      delta: row.delta,
      balanceAfter: row.balance_after,
      bookId: book?.id ?? null,
      bookTitle: book?.title?.trim() || null,
      formatName: formatName(book?.format_slug) ?? formatName(meta?.format),
      run: numberOr(meta?.run) ?? (spend.startsWith("cover:") ? numberOr(spend.split(":")[2]) : null),
      tier,
      chapter: numberOr(meta?.chapter),
      refunded: row.reason === "payment_refunded" ? numberOr(meta?.refunded) : null,
      currency: row.reason === "payment_refunded" && typeof meta?.currency === "string" ? meta.currency : null,
    };
    return {
      ...facts,
      id: row.id,
      at: row.created_at,
      relative: relativeDay(row.created_at, now),
      display: SET_REASONS.has(row.reason) ? "set" : "delta",
      ...activityCopy(facts),
    };
  });
}
