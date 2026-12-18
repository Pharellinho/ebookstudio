import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { SPEED_LEVELS, type PrintCurrency } from "@/lib/print/catalog";
import type { LuluJobSnapshot } from "@/lib/print/lulu";
import type {
  PrintAddress,
  PrintOrderRow,
  PrintOrderStatus,
  PrintOrderSummary,
  PrintTracking,
} from "@/lib/print/types";

/**
 * Reads and writes for printed-copy orders (migration 0019). This file is
 * the only writer of public.print_orders and public.printer_events.
 *
 * An order is touched by several actors that can run at the same time: the
 * Stripe webhook, the Lulu webhook, the order card's GET (which retries and
 * refreshes), and background work started with after(). Every write that
 * moves an order from one status to another is therefore CONDITIONAL: it
 * names the status (or attempt count) it expects to find, and does nothing
 * when someone else got there first. The caller then reads what is there.
 *
 * Database errors are thrown; the callers decide what they mean.
 */

/** How many times an order is sent to the printer before it is refunded. */
export const MAX_ATTEMPTS = 3;

/** A "preparing" run older than this died (timeout, crash, deploy): the order may be claimed again. */
const PREPARING_STALE_MS = 10 * 60 * 1000;

/** An unpaid Checkout lasts 24 h at most; past that the order is noise in the list. */
const PENDING_VISIBLE_MS = 24 * 60 * 60 * 1000;

const LAST_ERROR_MAX = 500;

/** Retries of a compare-and-swap write that lost a race, before giving up. */
const CAS_RETRIES = 4;

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

function now() {
  return new Date().toISOString();
}

function orders() {
  return admin().from("print_orders");
}

/** jsonb columns can come back null on rows written by hand; the rest of the code expects objects. */
function toRow(data: unknown): PrintOrderRow {
  const row = data as PrintOrderRow;
  return { ...row, notified: row.notified ?? {} };
}

function firstRow(data: unknown[] | null): PrintOrderRow | null {
  return data && data.length > 0 ? toRow(data[0]) : null;
}

/* The table does not exist yet: the code is deployed before migration 0019
   (Postgres 42P01; PostgREST answers PGRST205 when it is missing from its
   schema cache). */
function missingTable(error: { code?: string | null }): boolean {
  return error.code === "42P01" || error.code === "PGRST205";
}

async function findOne(column: string, value: string): Promise<PrintOrderRow | null> {
  const { data, error } = await orders().select("*").eq(column, value).maybeSingle();
  if (error) {
    /* No table, no order. The Stripe webhook looks every refund and dispute
       up here, subscriptions included: without this, deploying before the
       migration would make every one of them fail and never take the
       refunded credits back. */
    if (missingTable(error)) {
      console.error("print_orders is missing (migration 0019 not applied): treated as no order");
      return null;
    }
    throw new Error(error.message);
  }
  return data ? toRow(data) : null;
}

/* ------------------------------------------------------------------ */
/* Creation and lookups                                                */
/* ------------------------------------------------------------------ */

/**
 * Opens an order before the Checkout exists. The browser sends one id per
 * click (request_id, unique per user), so a double click or a retried
 * request lands on the same order instead of opening a second one: the
 * existing row comes back with created = false. The caller should check that
 * the returned order is for the book it expects.
 */
export async function createPendingOrder(input: {
  userId: string;
  bookId: string;
  requestId: string;
  bookTitle: string;
  product: string;
  pageCount: number;
  currency: PrintCurrency;
  bookAmount: number;
  shippingAmount: number;
  shippingLevel: string;
  shippingCountry: string;
  quotedCost: Record<string, unknown>;
}): Promise<{ order: PrintOrderRow; created: boolean }> {
  const { data, error } = await orders()
    .insert({
      user_id: input.userId,
      book_id: input.bookId,
      request_id: input.requestId,
      status: "pending_payment",
      book_title: input.bookTitle,
      product: input.product,
      page_count: input.pageCount,
      quantity: 1,
      currency: input.currency,
      book_amount: input.bookAmount,
      shipping_amount: input.shippingAmount,
      shipping_level: input.shippingLevel,
      shipping_country: input.shippingCountry,
      quoted_cost: input.quotedCost,
    })
    .select("*")
    .single();

  if (!error) return { order: toRow(data), created: true };

  if (error.code === "23505") {
    const { data: existing, error: readError } = await orders()
      .select("*")
      .eq("user_id", input.userId)
      .eq("request_id", input.requestId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (existing) return { order: toRow(existing), created: false };
  }
  throw new Error(error.message);
}

export async function attachCheckoutSession(orderId: string, sessionId: string): Promise<void> {
  const { error } = await orders()
    .update({ stripe_checkout_session_id: sessionId, updated_at: now() })
    .eq("id", orderId);
  if (error) throw new Error(error.message);
}

export async function getOrder(id: string): Promise<PrintOrderRow | null> {
  return findOne("id", id);
}

export async function getOrderForUser(id: string, userId: string): Promise<PrintOrderRow | null> {
  const { data, error } = await orders().select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toRow(data) : null;
}

/**
 * The orders the card shows for one book, newest first. A Checkout closed
 * unpaid ("expired") is not an order the author placed, and one left open
 * for more than a day will never be paid: both are left out.
 */
export async function listOrdersForBook(bookId: string, userId: string, limit = 10): Promise<PrintOrderRow[]> {
  const pendingSince = new Date(Date.now() - PENDING_VISIBLE_MS).toISOString();
  const { data, error } = await orders()
    .select("*")
    .eq("book_id", bookId)
    .eq("user_id", userId)
    .neq("status", "expired")
    .or(`status.neq.pending_payment,created_at.gte.${pendingSince}`)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map(toRow);
}

/** Shipped orders are polled for "delivered" this long; many carriers never report it (process.ts uses the same). */
const SHIPPED_FOLLOW_MS = 45 * 24 * 60 * 60 * 1000;
/** Printer statuses before production: a refunded order's job is followed while it may still become cancelable (process.ts). */
const BEFORE_PRODUCTION_AT_PRINTER = ["CREATED", "UNPAID", "PAYMENT_IN_PROGRESS", "PRODUCTION_DELAYED", "PRODUCTION_READY"];

/**
 * Orders of every author that may still need work, least recently checked
 * first, for the sweep (cron, and any print request): the order card is not
 * the only way an order moves on, since its author may never come back and
 * the book may be deleted.
 *
 * One small query per kind of need, each filtered in the database BEFORE
 * its limit: orders that are finished for good (refunded before the
 * printer, shipped long ago, a job closed at the printer) never take a
 * place in the list, however many of them pile up over the years.
 *   - paid, preparing, failed           a submission or a refund to (re)try
 *   - pending_payment with a Checkout   a payment whose webhook may be missing (24 h)
 *   - submitted, in_production          printer news a webhook may have missed
 *   - shipped in the last 45 days       "delivered", for the carriers that report it
 *   - refunded with a job the printer may still cancel (or has not reported on)
 */
export async function listOrdersNeedingWork(limit = 25): Promise<PrintOrderRow[]> {
  const nowMs = Date.now();
  const pendingSince = new Date(nowMs - PENDING_VISIBLE_MS).toISOString();
  const shippedSince = new Date(nowMs - SHIPPED_FOLLOW_MS).toISOString();
  const pick = () =>
    orders()
      .select("*")
      .order("checked_at", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: true })
      .limit(limit);

  const results = await Promise.all([
    pick().in("status", ["paid", "preparing", "failed"]),
    pick().eq("status", "pending_payment").not("stripe_checkout_session_id", "is", null).gte("created_at", pendingSince),
    pick().in("status", ["submitted", "in_production"]),
    pick().eq("status", "shipped").gte("shipped_at", shippedSince),
    pick()
      .eq("status", "refunded")
      .not("printer_order_id", "is", null)
      .or(`printer_status.is.null,printer_status.in.(${BEFORE_PRODUCTION_AT_PRINTER.join(",")})`),
  ]);

  const rows = new Map<string, PrintOrderRow>();
  for (const { data, error } of results) {
    if (error) throw new Error(error.message);
    for (const row of data ?? []) rows.set((row as PrintOrderRow).id, toRow(row));
  }
  const checked = (row: PrintOrderRow) => (row.checked_at ? Date.parse(row.checked_at) : 0);
  return [...rows.values()].sort((a, b) => checked(a) - checked(b)).slice(0, limit);
}

export async function findOrderBySession(sessionId: string): Promise<PrintOrderRow | null> {
  return findOne("stripe_checkout_session_id", sessionId);
}

export async function findOrderByPaymentIntent(paymentIntentId: string): Promise<PrintOrderRow | null> {
  return findOne("stripe_payment_intent_id", paymentIntentId);
}

export async function findOrderByPrinterJob(jobId: string): Promise<PrintOrderRow | null> {
  return findOne("printer_order_id", jobId);
}

/* ------------------------------------------------------------------ */
/* Payment                                                             */
/* ------------------------------------------------------------------ */

/**
 * Stripe confirmed the payment. Only an order still waiting for it moves
 * (an "expired" one too: an asynchronous payment can succeed after the
 * session closed), so a redelivered webhook or the GET route's own check
 * cannot reset an order that is already further along. Returns the row as
 * it is now, whoever moved it; null when the order does not exist.
 */
export async function markOrderPaid(input: {
  orderId: string;
  sessionId: string;
  paymentIntentId: string | null;
  totalAmount: number | null;
  address: PrintAddress;
  contactEmail: string | null;
}): Promise<PrintOrderRow | null> {
  const { data, error } = await orders()
    .update({
      status: "paid",
      stripe_checkout_session_id: input.sessionId,
      stripe_payment_intent_id: input.paymentIntentId,
      total_amount: input.totalAmount,
      shipping_address: input.address,
      contact_email: input.contactEmail,
      paid_at: now(),
      updated_at: now(),
    })
    .eq("id", input.orderId)
    .in("status", ["pending_payment", "expired"])
    .select("*");
  if (error) throw new Error(error.message);
  return firstRow(data) ?? getOrder(input.orderId);
}

export async function markOrderExpired(sessionId: string): Promise<void> {
  const { error } = await orders()
    .update({ status: "expired", updated_at: now() })
    .eq("stripe_checkout_session_id", sessionId)
    .eq("status", "pending_payment");
  if (error) throw new Error(error.message);
}

/* ------------------------------------------------------------------ */
/* Submission to the printer                                           */
/* ------------------------------------------------------------------ */

/**
 * Takes the order for one submission run, so that the Stripe webhook and
 * the GET route never build and send the same book twice at once.
 *
 * Claimable: a paid order, a failed one with attempts left, or one stuck in
 * "preparing" by a run that died more than 10 minutes ago; never one the
 * printer already has (printer_order_id set). The attempt counter cannot be
 * incremented in place through the API, so the write is a compare-and-swap
 * on the count read just before: of two racers, only the first matches.
 */
export async function claimOrderForSubmission(orderId: string): Promise<PrintOrderRow | null> {
  const current = await getOrder(orderId);
  if (!current) return null;
  if (current.printer_order_id || current.attempts >= MAX_ATTEMPTS) return null;

  const staleBefore = new Date(Date.now() - PREPARING_STALE_MS).toISOString();
  const claimable =
    current.status === "paid" ||
    current.status === "failed" ||
    (current.status === "preparing" &&
      (!current.claimed_at || Date.parse(current.claimed_at) < Date.parse(staleBefore)));
  if (!claimable) return null;

  const { data, error } = await orders()
    .update({ status: "preparing", claimed_at: now(), attempts: current.attempts + 1, updated_at: now() })
    .eq("id", orderId)
    .eq("attempts", current.attempts)
    .is("printer_order_id", null)
    .or(
      `status.in.(paid,failed),and(status.eq.preparing,claimed_at.lt.${staleBefore}),and(status.eq.preparing,claimed_at.is.null)`,
    )
    .select("*");
  if (error) throw new Error(error.message);
  return firstRow(data);
}

/**
 * The printer accepted the job. Normally the order is still "preparing";
 * but a printer webhook can arrive first and move it further (or a refund
 * in Stripe can close it), in which case the status is left as it is and
 * only the job id and file paths are recorded, so the job can still be
 * found and canceled.
 */
export async function recordSubmitted(
  orderId: string,
  input: { printerOrderId: string; printerStatus: string; interiorPath: string; coverPath: string },
): Promise<PrintOrderRow> {
  const details = {
    printer_order_id: input.printerOrderId,
    interior_path: input.interiorPath,
    cover_path: input.coverPath,
    claimed_at: null,
    last_error: null,
    updated_at: now(),
  };

  const { data, error } = await orders()
    .update({ ...details, status: "submitted", printer_status: input.printerStatus, submitted_at: now() })
    .eq("id", orderId)
    .in("status", ["paid", "preparing", "failed"])
    .select("*");
  if (error) throw new Error(error.message);
  const moved = firstRow(data);
  if (moved) return moved;

  const { data: kept, error: keptError } = await orders()
    .update(details)
    .eq("id", orderId)
    .select("*");
  if (keptError) throw new Error(keptError.message);
  const row = firstRow(kept);
  if (!row) throw new Error("print_order_not_found");
  return row;
}

/**
 * This run could not get the book to the printer. Only a run that holds
 * the order ("preparing") records it, so a late failure from a run that
 * was considered dead cannot undo what a newer run achieved. The caller
 * compares `attempts` with MAX_ATTEMPTS to decide on a refund.
 */
export async function recordFailure(orderId: string, error: string): Promise<PrintOrderRow> {
  const { data, error: dbError } = await orders()
    .update({
      status: "failed",
      last_error: error.slice(0, LAST_ERROR_MAX),
      claimed_at: null,
      updated_at: now(),
    })
    .eq("id", orderId)
    .eq("status", "preparing")
    .select("*");
  if (dbError) throw new Error(dbError.message);
  const failed = firstRow(data);
  if (failed) return failed;
  const current = await getOrder(orderId);
  if (!current) throw new Error("print_order_not_found");
  return current;
}

/* ------------------------------------------------------------------ */
/* Printer status                                                      */
/* ------------------------------------------------------------------ */

/**
 * How far along an order is, for "never move backwards": webhooks and
 * status polls arrive out of order, and an older "in production" must not
 * undo a "shipped". The statuses before the printer has the job share the
 * lowest rank; pending_payment/expired (not paid) and the closed statuses
 * (refunded, canceled) have none and are never moved by the printer.
 */
const RANK: Partial<Record<PrintOrderStatus, number>> = {
  paid: 0,
  preparing: 0,
  failed: 0,
  submitted: 1,
  in_production: 2,
  shipped: 3,
  delivered: 4,
};

/** Lulu's job status → ours. REJECTED / CANCELED map to nothing: the caller refunds. */
function statusFromPrinter(printerStatus: string): PrintOrderStatus | null {
  switch (printerStatus.toUpperCase()) {
    case "CREATED":
    case "UNPAID":
    case "PAYMENT_IN_PROGRESS":
    case "PRODUCTION_DELAYED":
    case "PRODUCTION_READY":
      return "submitted";
    case "IN_PRODUCTION":
      return "in_production";
    case "SHIPPED":
      return "shipped";
    case "DELIVERED":
      return "delivered";
    default:
      return null;
  }
}

function hasTracking(tracking: PrintTracking | null): tracking is PrintTracking {
  return Boolean(tracking && (tracking.id || tracking.urls.length > 0));
}

/**
 * Records what the printer says about a job. Our status moves only
 * forwards and never out of refunded/canceled; the printer's own status,
 * message, cost and the time of the check are always stored. When the
 * printer reports a job the order did not know yet (the job was created but
 * the run died before recording it), the job id is adopted.
 *
 * The write is a compare-and-swap on the status read, retried when another
 * writer changed it in between. `changed` says whether OUR status moved.
 */
export async function applyPrinterSnapshot(
  order: PrintOrderRow,
  snapshot: LuluJobSnapshot,
): Promise<{ order: PrintOrderRow; changed: boolean }> {
  let current = order;

  for (let attempt = 0; attempt < CAS_RETRIES; attempt++) {
    const update: Record<string, unknown> = {
      printer_status: snapshot.status,
      printer_status_message: snapshot.statusMessage,
      checked_at: now(),
      updated_at: now(),
    };

    if (snapshot.totalCostInclTax !== null || snapshot.totalCostExclTax !== null) {
      update.printer_cost = {
        total_cost_incl_tax: snapshot.totalCostInclTax,
        total_cost_excl_tax: snapshot.totalCostExclTax,
        currency: snapshot.currency,
      };
    }
    if (hasTracking(snapshot.tracking)) update.tracking = snapshot.tracking;

    const currentRank = RANK[current.status];
    const target = statusFromPrinter(snapshot.status);
    const targetRank = target ? RANK[target] : undefined;
    const moves =
      target !== null && currentRank !== undefined && targetRank !== undefined && targetRank > currentRank;

    /* A refunded order adopts its job too: the sweep follows refunded rows
       by job id until the job is canceled (or reported as printing). */
    if ((currentRank !== undefined || current.status === "refunded") && !current.printer_order_id && snapshot.id) {
      update.printer_order_id = snapshot.id;
    }

    if (moves && target) {
      update.status = target;
      if (currentRank === 0) {
        update.claimed_at = null;
        update.last_error = null;
        if (!current.submitted_at) update.submitted_at = now();
      }
      if ((target === "shipped" || target === "delivered") && !current.shipped_at) {
        update.shipped_at = target === "shipped" && snapshot.changedAt ? snapshot.changedAt : now();
      }
    }

    const { data, error } = await orders()
      .update(update)
      .eq("id", current.id)
      .eq("status", current.status)
      .select("*");
    if (error) throw new Error(error.message);
    const written = firstRow(data);
    if (written) return { order: written, changed: moves };

    const fresh = await getOrder(current.id);
    if (!fresh) throw new Error("print_order_not_found");
    current = fresh;
  }

  return { order: current, changed: false };
}

/* ------------------------------------------------------------------ */
/* Refunds, notifications, bookkeeping                                 */
/* ------------------------------------------------------------------ */

/** The payment was refunded in full: nothing will ship. Any status may end here. */
export async function markRefunded(orderId: string, reason: string): Promise<PrintOrderRow | null> {
  const { data, error } = await orders()
    .update({
      status: "refunded",
      last_error: reason.slice(0, LAST_ERROR_MAX),
      claimed_at: null,
      updated_at: now(),
    })
    .eq("id", orderId)
    .select("*");
  if (error) throw new Error(error.message);
  return firstRow(data);
}

/**
 * Marks an order email as sent, before it is sent. True only for the call
 * that set the mark, so two racers (the Stripe webhook and the GET route,
 * two webhook deliveries) send one email between them.
 *
 * The mark lives in a jsonb object that holds the other marks too; it is
 * written whole, conditionally on the key being absent AND on the row not
 * having changed since it was read (updated_at), so a concurrent write of
 * another mark is never lost. On a lost race the row is read again.
 */
/**
 * Marks that a message about this order went out: the author's emails
 * (confirmed, shipped, refunded) and the founder's alerts (printer_error,
 * cancel_failed). True only for the call that set it, so two racers send
 * one message.
 */
export type NotifiedKey =
  | "confirmed"
  | "shipped"
  | "refunded"
  | "printer_error"
  | "cancel_failed"
  | "printer_stuck"
  | "duplicate_job"
  | "print_switched_off"
  | "printer_unreachable"
  | "shipping_over_cost"
  | "thin_margin";

export async function markNotified(orderId: string, key: NotifiedKey): Promise<boolean> {
  for (let attempt = 0; attempt < CAS_RETRIES; attempt++) {
    const current = await getOrder(orderId);
    if (!current || current.notified[key]) return false;

    const { data, error } = await orders()
      .update({ notified: { ...current.notified, [key]: now() }, updated_at: now() })
      .eq("id", orderId)
      .eq("updated_at", current.updated_at)
      .is(`notified->>${key}`, null)
      .select("id");
    if (error) throw new Error(error.message);
    if ((data?.length ?? 0) > 0) return true;
  }
  return false;
}

export async function touchChecked(orderId: string): Promise<void> {
  const { error } = await orders().update({ checked_at: now() }).eq("id", orderId);
  if (error) throw new Error(error.message);
}

/** True the first time an event id is seen; false on a redelivery. */
export async function recordPrinterEvent(id: string, printer: string): Promise<boolean> {
  const { error } = await admin().from("printer_events").insert({ id, printer });
  if (!error) return true;
  if (error.code === "23505") return false;
  throw new Error(error.message);
}

function speedLabel(level: string): string {
  const upper = level.toUpperCase();
  if ((SPEED_LEVELS.standard as readonly string[]).includes(upper)) return "Standard";
  if ((SPEED_LEVELS.faster as readonly string[]).includes(upper)) return "Faster";
  return level;
}

/** What the order card may see: no address, no ids from Stripe or the printer, no errors. */
export function summarizeOrder(order: PrintOrderRow): PrintOrderSummary {
  return {
    id: order.id,
    status: order.status,
    createdAt: order.created_at,
    currency: order.currency,
    total: order.total_amount ?? order.book_amount + order.shipping_amount,
    speed: speedLabel(order.shipping_level),
    country: order.shipping_country,
    tracking: order.tracking,
    problem: (order.printer_status ?? "").toUpperCase() === "ERROR" && !["refunded", "shipped", "delivered"].includes(order.status),
  };
}
