import "server-only";
import type Stripe from "stripe";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getBookForUser, type BookRow } from "@/lib/books";
import { COVER_BUCKET } from "@/lib/covers";
import { loadCover } from "@/lib/export/document";
import { getStripe, stripeConfigured } from "@/lib/billing/stripe";
import { sendPrintOrderAlert, sendPrintOrderConfirmed, sendPrintOrderRefunded, sendPrintOrderShipped } from "@/lib/email";
import { site } from "@/lib/site";
import {
  BOOK_PRICE,
  COLORING_PRODUCT,
  SPEED_LEVELS,
  coloringPrintPageCount,
  formatMoney,
  shippingPrice,
  type PrintCountry,
  type PrintCurrency,
  type PrintSpeed,
} from "@/lib/print/catalog";
import {
  LuluError,
  luluCancelPrintJob,
  luluApiBase,
  luluConfigured,
  luluCoverDimensions,
  luluCreatePrintJob,
  luluFindJobByExternalId,
  luluGetPrintJob,
  luluShippingOptions,
  type LuluJobSnapshot,
  type LuluShippingOption,
} from "@/lib/print/lulu";
import {
  MAX_ATTEMPTS,
  applyPrinterSnapshot,
  claimOrderForSubmission,
  findOrderByPrinterJob,
  findOrderBySession,
  getOrder,
  listOrdersNeedingWork,
  markNotified,
  markOrderExpired,
  markOrderPaid,
  markRefunded,
  recordFailure,
  recordSubmitted,
  touchChecked,
} from "@/lib/print/orders";
import { coloringPicturesCount, renderColoringPrintFiles } from "@/lib/print/files";
import type { PrintAddress, PrintOrderRow, PrintShippingQuote } from "@/lib/print/types";

/**
 * Printed copies, end to end: what can be ordered, at what price, and what
 * happens once Stripe says the author paid.
 *
 *   quote      the printer's shipping cost per speed, turned into our price
 *   checkout   (route) an order row, then a Stripe Checkout for it
 *   settle     Stripe says paid → the order is "paid", with the address
 *   submit     build the two PDFs, store them, send the job to Lulu
 *   follow     Lulu's webhook (or a poll from the order card) moves the
 *              order along: printing, shipped, delivered
 *   refund     the printer refused or canceled, or three submissions failed:
 *              the money goes back in full, automatically
 *
 * Work happens on four triggers: the Stripe webhook (first submission, in
 * after()), the Lulu webhook (status changes), the order card's GET
 * (retries, status polls, a missed Stripe webhook, for that book), and the
 * sweep (sweepPrintOrders: every author's open orders, from the daily cron
 * and at most every 5 minutes after any print request or webhook).
 * Every step is safe to run twice: the order row's conditional writes
 * (orders.ts) decide who does what.
 */

/** Our support address: what Lulu and its carriers see, never the author's own email. */
const PRINT_CONTACT_EMAIL = `hello@${site.domain}`;

/** Lulu fetches the files from these links; a week leaves room for its retries and a delayed job. */
const FILE_LINK_SECONDS = 7 * 24 * 60 * 60;

/** A status the printer already gave is asked again after this long (order card polls only). */
const CHECK_EVERY_MS = 10 * 60 * 1000;
/** Printer polls per GET: each one is an API call the author's page waits on. */
const POLLS_PER_REFRESH = 3;
/** An open Checkout older than this is asked of Stripe, in case its webhook never came. */
const PENDING_CHECK_AFTER_MS = 2 * 60 * 1000;
/** A failed submission waits this long times its attempt count before the next try. */
const RETRY_BACKOFF_MS = 2 * 60 * 1000;
/** A "preparing" run older than this died (orders.ts uses the same 10 minutes). */
const PREPARING_STALE_MS = 10 * 60 * 1000;
/** Shipped orders are polled for "delivered" this long; many carriers never report it. */
const SHIPPED_POLL_FOR_MS = 45 * 24 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Printer statuses that end a job without printing it: the order is refunded. */
const PRINTER_DEAD = new Set(["REJECTED", "CANCELED"]);
/**
 * Statuses of a job that will not print as it stands: never adopted as the
 * live job of an order. ERROR is Lulu's "a problem surfaced in production";
 * it needs a person (Lulu may reprint), so it alerts instead of refunding.
 */
const PRINTER_NOT_LIVE = new Set(["REJECTED", "CANCELED", "ERROR"]);
/**
 * Statuses in which Lulu accepts a cancel (its documented transitions to
 * CANCELED). PAYMENT_IN_PROGRESS and PRODUCTION_READY are refused with a 400.
 */
const PRINTER_CANCELABLE = new Set(["CREATED", "UNPAID", "PRODUCTION_DELAYED"]);
/**
 * Lulu is charging our account: it leaves this status for UNPAID (charge
 * failed) or PRODUCTION_DELAYED, both cancelable again. A cancel waits for it.
 */
const PRINTER_PAYING = "PAYMENT_IN_PROGRESS";
/** Every status before production: polled while an order needs them, and watched for a stuck job. */
const PRINTER_BEFORE_PRODUCTION = new Set([...PRINTER_CANCELABLE, PRINTER_PAYING, "PRODUCTION_READY"]);
/** A job still in one of those statuses this long after submission is reported (Lulu's own hold is 2 h). */
const PRINTER_STUCK_AFTER_MS = 12 * 60 * 60 * 1000;
/** Every job is UNPAID for minutes while Lulu charges our account; this long means the charge failed. */
const PRINTER_UNPAID_AFTER_MS = 2 * 60 * 60 * 1000;

const LULU_PRODUCTION_BASE = "https://api.lulu.com";
let modeMismatchLogged = false;

/**
 * Real money must go to the real printer, and test money to the sandbox.
 * A live Stripe key with Lulu's sandbox (LULU_API_BASE left unset) would
 * take an author's money for a book that is never printed, with no refund
 * and no alert; the reverse would print real books for test payments.
 * Either mismatch keeps printing off.
 */
function printModesMatch(): boolean {
  const stripeLive = process.env.STRIPE_SECRET_KEY?.trim().startsWith("sk_live_") ?? false;
  const luluLive = luluApiBase() === LULU_PRODUCTION_BASE;
  if (stripeLive === luluLive) return true;
  if (!modeMismatchLogged) {
    modeMismatchLogged = true;
    console.error(
      `print: printing is off because Stripe is in ${stripeLive ? "live" : "test"} mode and Lulu points at ${luluApiBase()}. ` +
        `Set LULU_API_BASE=${stripeLive ? LULU_PRODUCTION_BASE : "https://api.sandbox.lulu.com"} with the matching Lulu keys.`,
    );
  }
  return false;
}

export function printAvailable(): boolean {
  return luluConfigured() && stripeConfigured() && printModesMatch();
}

/**
 * Whether the printer accepts our keys and knows the product, asked the way
 * the submission will (cover dimensions need a login; the shipping quote
 * does not). False on any failure, logged: the checkout then refuses to
 * take money it could not turn into a book.
 */
export async function printerLoginWorks(pageCount: number): Promise<boolean> {
  try {
    await luluCoverDimensions({ product: COLORING_PRODUCT, pageCount });
    return true;
  } catch (error) {
    console.error("print: the printer refused or did not answer before checkout", failureCode(error));
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* What can be ordered                                                 */
/* ------------------------------------------------------------------ */

export type PrintIneligibleReason = "not_coloring" | "pages_not_ready" | "no_cover";

export type PrintEligibility = {
  eligible: boolean;
  reason: PrintIneligibleReason | null;
  /** Pictures in the book (ready or not). */
  pictures: number;
  /** Interior pages the printer would get for them. */
  pageCount: number;
};

/**
 * Whether this book can be printed now: a coloring book whose every page
 * is drawn, with a chosen cover. The same rule for the card, the quote,
 * the checkout and (again, against the snapshot) the submission.
 */
export async function printEligibility(book: BookRow): Promise<PrintEligibility> {
  if (book.format_slug !== "coloring-book") {
    return { eligible: false, reason: "not_coloring", pictures: 0, pageCount: 0 };
  }
  const { total, ready } = await coloringPicturesCount(book.id);
  const pageCount = coloringPrintPageCount(total);
  if (total === 0 || ready !== total) return { eligible: false, reason: "pages_not_ready", pictures: total, pageCount };
  if (!book.cover_url) return { eligible: false, reason: "no_cover", pictures: total, pageCount };
  return { eligible: true, reason: null, pictures: total, pageCount };
}

export type PrintQuote = {
  currency: PrintCurrency;
  bookAmount: number;
  quotes: PrintShippingQuote[];
  /** The printer's option behind each quoted speed, for the order's quoted_cost. */
  options: Partial<Record<PrintSpeed, LuluShippingOption>>;
};

/**
 * Our shipping prices for one country: per speed, the cheapest printer
 * option of that speed's levels a private address can use, marked up by
 * shippingPrice(). A speed with no option is left out. Throws when the
 * printer cannot be asked (the routes answer quote_failed).
 */
export async function quotePrintShipping(country: PrintCountry, pageCount: number): Promise<PrintQuote> {
  const currency = country.currency;
  const printerCurrency = currency === "eur" ? "EUR" : "USD";
  const all = await luluShippingOptions({
    product: COLORING_PRODUCT,
    pageCount,
    quantity: 1,
    country: country.code,
    state: country.quoteState ?? null,
    currency: printerCurrency,
  });

  const usable = all.filter(
    (option) => option.active && !option.businessOnly && option.currency.toUpperCase() === printerCurrency,
  );
  const options: Partial<Record<PrintSpeed, LuluShippingOption>> = {};
  const quotes: PrintShippingQuote[] = [];
  for (const speed of Object.keys(SPEED_LEVELS) as PrintSpeed[]) {
    const levels = SPEED_LEVELS[speed] as readonly string[];
    const cheapest = usable
      .filter((option) => levels.includes(option.level.toUpperCase()))
      .sort((a, b) => a.costExclTax - b.costExclTax)[0];
    if (!cheapest) continue;
    options[speed] = cheapest;
    quotes.push({
      speed,
      level: cheapest.level.toUpperCase(),
      amount: shippingPrice(cheapest.costExclTax),
      daysMin: cheapest.totalDaysMin,
      daysMax: cheapest.totalDaysMax,
      traceable: cheapest.traceable,
    });
  }
  return { currency, bookAmount: BOOK_PRICE[currency], quotes, options };
}

/* ------------------------------------------------------------------ */
/* Payment                                                             */
/* ------------------------------------------------------------------ */

function text(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

/* Stripe's subdivision codes are ISO 3166-2 without the country prefix for
   the countries that have them ("NY", "ON"); anything longer is a name
   Lulu would not accept as a state_code, so it is left out. */
function stateCode(value: string | null | undefined): string | null {
  const state = text(value).toUpperCase();
  if (!state) return null;
  const withoutPrefix = state.includes("-") ? state.split("-").pop() ?? "" : state;
  return /^[A-Z0-9]{1,3}$/.test(withoutPrefix) ? withoutPrefix : null;
}

/** The shipping address from a paid Checkout, as the printer needs it. */
function addressFromSession(session: Stripe.Checkout.Session): PrintAddress {
  const shipping = session.collected_information?.shipping_details ?? null;
  const address = shipping?.address ?? session.customer_details?.address ?? null;
  return {
    name: text(shipping?.name) || text(session.customer_details?.name),
    street1: text(address?.line1),
    street2: text(address?.line2) || null,
    city: text(address?.city),
    state: stateCode(address?.state),
    postcode: text(address?.postal_code),
    country: text(address?.country).toUpperCase(),
    phone: text(session.customer_details?.phone),
  };
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/**
 * A completed Checkout of a printed copy → the order is paid, with the
 * address and phone the author typed there. Returns the order to send to
 * the printer, or null when this is not a paid print order (a subscription
 * Checkout, an asynchronous payment still pending) or the order is past
 * that point already (a redelivered webhook). Database errors are thrown:
 * the Stripe webhook answers 500 and Stripe delivers it again.
 */
export async function settlePaidCheckout(session: Stripe.Checkout.Session): Promise<string | null> {
  if (session.mode !== "payment" || session.metadata?.kind !== "print_order") return null;
  if (session.payment_status !== "paid") return null;

  const metaId = session.metadata?.order_id ?? "";
  const order = UUID.test(metaId) ? await getOrder(metaId) : await findOrderBySession(session.id);
  if (!order) {
    console.error("print checkout paid for an unknown order", session.id);
    return null;
  }

  const row = await markOrderPaid({
    orderId: order.id,
    sessionId: session.id,
    paymentIntentId: idOf(session.payment_intent),
    totalAmount: typeof session.amount_total === "number" ? session.amount_total : null,
    address: addressFromSession(session),
    contactEmail: text(session.customer_details?.email) || text(session.customer_email) || null,
  });
  if (!row) return null;
  return row.status === "paid" || row.status === "failed" || row.status === "preparing" ? row.id : null;
}

/* ------------------------------------------------------------------ */
/* Submission                                                          */
/* ------------------------------------------------------------------ */

/**
 * A failure that another attempt cannot fix (the book was deleted or
 * changed, the printer refused the address): the order is refunded at
 * once instead of after three tries. Without this, a book deleted after
 * payment would wait forever: retries are started from that book's page.
 */
class PermanentPrintError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "PermanentPrintError";
  }
}

function storage() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("supabase_not_configured");
  return supabase.storage.from(COVER_BUCKET);
}

/**
 * Stores one print file under print/<order>/ (not exports/, which is swept
 * every hour) and returns a link the printer can fetch for a week.
 */
async function storePrintFile(orderId: string, name: string, bytes: Buffer): Promise<{ path: string; url: string }> {
  const path = `print/${orderId}/${name}`;
  const { error } = await storage().upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (error) throw new Error(`upload_failed: ${error.message}`);
  const { data, error: signError } = await storage().createSignedUrl(path, FILE_LINK_SECONDS);
  if (signError || !data?.signedUrl) throw new Error(`sign_failed: ${signError?.message ?? "no url"}`);
  return { path, url: data.signedUrl };
}

function addressComplete(address: PrintAddress | null): address is PrintAddress {
  return Boolean(address && address.name && address.street1 && address.city && address.postcode && address.country);
}

/** Days for the confirmation email, from the quote the price was made with. */
function deliveryNote(order: PrintOrderRow): string | null {
  const quoted = order.quoted_cost ?? {};
  const min = typeof quoted.daysMin === "number" ? quoted.daysMin : null;
  const max = typeof quoted.daysMax === "number" ? quoted.daysMax : null;
  if (min === null && max === null) return null;
  const range = min !== null && max !== null && min !== max ? `${min}–${max}` : String(max ?? min);
  return `Printing and delivery usually take about ${range} business days.`;
}

/**
 * The printer level to ship with, checked against the real address. The
 * price was quoted for a representative state (New York for the US), and
 * a few places cost more or lack a level: Alaska and Hawaii, Puerto Rico
 * has no home-delivery courier, Guam only priority mail. When the paid
 * level is not offered there, the cheapest level of the same speed is
 * used, else the cheapest at all, so the book still goes out. A cost above
 * what the author paid for shipping is logged (we absorb it). When the
 * printer cannot be asked, the paid level is used as it is.
 */
async function shippingLevelFor(order: PrintOrderRow, address: PrintAddress): Promise<string> {
  const paid = order.shipping_level.toUpperCase();
  let options: LuluShippingOption[];
  try {
    options = await luluShippingOptions({
      product: order.product,
      pageCount: order.page_count,
      quantity: order.quantity,
      country: address.country,
      state: address.state,
      currency: order.currency === "eur" ? "EUR" : "USD",
    });
  } catch (error) {
    console.warn("print submit: shipping recheck failed, using the paid level", order.id, failureCode(error));
    return paid;
  }
  const usable = options.filter((option) => option.active && !option.businessOnly);
  const cheapest = (list: LuluShippingOption[]) => [...list].sort((a, b) => a.costExclTax - b.costExclTax)[0];
  const speed = (Object.keys(SPEED_LEVELS) as PrintSpeed[]).find((key) =>
    (SPEED_LEVELS[key] as readonly string[]).includes(paid),
  );
  const chosen =
    usable.find((option) => option.level.toUpperCase() === paid) ??
    (speed ? cheapest(usable.filter((option) => (SPEED_LEVELS[speed] as readonly string[]).includes(option.level.toUpperCase()))) : undefined) ??
    cheapest(usable);
  if (!chosen) return paid;
  const level = chosen.level.toUpperCase();
  if (level !== paid) console.warn("print submit: paid level not offered at this address", order.id, paid, "→", level);
  if (Math.round(chosen.costExclTax * 100) > order.shipping_amount) {
    console.warn("print submit: shipping costs more than the author paid", order.id, chosen.costExclTax, order.shipping_amount / 100);
    /* We absorb it and the book goes out, but a person should know: a
       remote address (Canary Islands, Alaska, a territory) can cost more
       than the whole margin. */
    const alert = await markNotified(order.id, "shipping_over_cost").catch(() => false);
    if (alert) {
      await alertFounder(order.id, order.book_title, "Shipping costs more than the author paid", [
        `Lulu charges ${chosen.costExclTax.toFixed(2)} ${chosen.currency} before tax for ${level} to ${address.country}${address.state ? ` (${address.state})` : ""}; the author paid ${formatMoney(order.shipping_amount, order.currency)} for ${paid}.`,
        "The book is sent anyway and the difference comes out of the margin. If this repeats for a region, its price needs a look.",
      ]);
    }
  }
  return level;
}

/**
 * Builds and sends one claimed order. Returns the printer's job; throws on
 * any failure (PermanentPrintError when retrying cannot help).
 */
async function sendToPrinter(order: PrintOrderRow): Promise<LuluJobSnapshot> {
  if (!addressComplete(order.shipping_address)) throw new PermanentPrintError("address_missing");
  if (!order.book_id) throw new PermanentPrintError("book_missing");

  const book = await getBookForUser(order.book_id, order.user_id);
  if (!book) throw new PermanentPrintError("book_missing");
  if (book.format_slug !== "coloring-book") throw new PermanentPrintError("book_changed");
  if (!book.cover_url) throw new PermanentPrintError("book_changed");

  /* The author may be redrawing a page right now: not ready is worth
     another try, a different number of pictures is not (it is no longer
     the book that was priced and paid for). */
  const { total, ready } = await coloringPicturesCount(book.id);
  if (coloringPrintPageCount(total) !== order.page_count) throw new PermanentPrintError("book_changed");
  if (ready !== total) throw new Error("pages_not_ready");

  /* loadCover never throws: null here with a cover_url set is a storage
     hiccup, worth another try. */
  const cover = await loadCover(book);
  if (!cover) throw new Error("cover_unavailable");

  const coverSize = await luluCoverDimensions({ product: order.product, pageCount: order.page_count });
  let files: Awaited<ReturnType<typeof renderColoringPrintFiles>>;
  try {
    files = await renderColoringPrintFiles({ book, cover, pageCount: order.page_count, coverSize });
  } catch (error) {
    if (error instanceof Error && error.message === "page_count_mismatch") throw new PermanentPrintError("book_changed");
    throw error;
  }

  const interior = await storePrintFile(order.id, "interior.pdf", files.interior);
  const coverFile = await storePrintFile(order.id, "cover.pdf", files.cover);

  /* A create call that timed out may have reached Lulu anyway: look for
     the job first, so a retry never prints the book twice. A job Lulu
     already refused, canceled or errored is not retried with the same files. */
  const existing = await luluFindJobByExternalId(order.id);
  if (existing && PRINTER_NOT_LIVE.has(existing.status)) throw new PermanentPrintError("printer_rejected");
  const job =
    existing ??
    (await luluCreatePrintJob({
      externalId: order.id,
      title: order.book_title,
      product: order.product,
      quantity: order.quantity,
      interiorUrl: interior.url,
      coverUrl: coverFile.url,
      shippingLevel: await shippingLevelFor(order, order.shipping_address),
      contactEmail: PRINT_CONTACT_EMAIL,
      address: order.shipping_address,
    }));

  await recordSubmitted(order.id, {
    printerOrderId: job.id,
    printerStatus: job.status,
    interiorPath: interior.path,
    coverPath: coverFile.path,
  });
  return job;
}

/* What is worth keeping in last_error: a short code, never Lulu's whole
   answer (it can echo the address). */
function failureCode(error: unknown): string {
  if (error instanceof LuluError) return `lulu ${error.status}: ${error.message}`;
  if (error instanceof Error) return error.message || error.name;
  return "unknown_error";
}

/* Lulu refusing the request itself (bad address, bad shipping level) gives
   the same answer on every try. Its other refusals (credentials, an
   unknown product) are ours to fix, so they use up attempts instead. */
function isPermanent(error: unknown): boolean {
  if (error instanceof PermanentPrintError) return true;
  return error instanceof LuluError && !error.retryable && (error.status === 400 || error.status === 422);
}

function refundReasonFor(error: unknown): string {
  if (error instanceof PermanentPrintError) return error.message;
  if (error instanceof LuluError) return "printer_refused";
  return "print_failed";
}

/**
 * Takes a paid order to the printer: claim, check the book is still the
 * one paid for, build the files, send the job, email the author. A failure
 * is recorded; the third one, or one that cannot be fixed by retrying,
 * refunds the order. Never throws: it runs inside after().
 */
export async function submitPrintOrder(orderId: string): Promise<void> {
  /* Printing switched off, or Stripe and Lulu not in the same mode: the
     order stays paid, untouched, and the sweep reports it to a person
     (reportOrdersLeftOpen). Never sent to a sandbox for real money. */
  if (!printAvailable()) {
    console.error("print submit: printing is unavailable, order left paid", orderId);
    return;
  }
  let claimed: PrintOrderRow | null;
  try {
    claimed = await claimOrderForSubmission(orderId);
  } catch (error) {
    console.error("print submit: claim failed", orderId, failureCode(error));
    return;
  }
  if (!claimed) return;

  try {
    await sendToPrinter(claimed);
  } catch (error) {
    const code = failureCode(error);
    console.error("print submit failed", orderId, `attempt ${claimed.attempts}/${MAX_ATTEMPTS}`, code);
    let row: PrintOrderRow;
    try {
      row = await recordFailure(orderId, code);
    } catch (dbError) {
      // Left "preparing": the sweep sees it as stale in 10 minutes and takes it from there.
      console.error("print submit: could not record the failure", orderId, failureCode(dbError));
      return;
    }
    /* Only a failure this run recorded is acted on. If the order moved on
       meanwhile (a webhook adopted the job, a refund landed), it is no
       longer this run's to refund. */
    if (row.status !== "failed") return;
    if (!isPermanent(error) && row.attempts < MAX_ATTEMPTS) return;

    /* A create call that timed out may still have reached the printer: a
       live job under this order means the book is on its way after all. */
    let live: LuluJobSnapshot | null;
    try {
      live = await liveJobOf(orderId);
    } catch (lookupError) {
      // Unknown: never refund (or cancel) on a guess. The sweep asks again.
      console.error("print submit: could not look for a live job before refunding", orderId, failureCode(lookupError));
      await alertPrinterUnreachable(row, lookupError);
      return;
    }
    if (live) {
      await handlePrinterSnapshot(live, { fresh: true }).catch((handleError) =>
        console.error("print submit: could not adopt the live job", orderId, live?.id, failureCode(handleError)),
      );
      await confirmOrder(orderId);
      return;
    }
    if (error instanceof LuluError) {
      await alertFounder(orderId, row.book_title, "The printer refused an order", [
        `Lulu answered: ${error.message}`,
        "The author is refunded automatically. If the address looks fine, check the order with Lulu support.",
      ]);
    }
    await refundPrintOrder(orderId, refundReasonFor(error));
    return;
  }

  /* A refund may have landed while the files were being built (a refund by
     hand in Stripe): the job that was just sent must then be canceled, or
     the book ships for free. */
  try {
    const order = await getOrder(orderId);
    if (order?.status === "refunded") {
      await cancelPrinterJobOf(orderId);
      return;
    }
  } catch (error) {
    console.error("print submit: could not re-read the order", orderId, failureCode(error));
  }
  await confirmOrder(orderId);
}

/** The printer's job for this order when it is live (not refused, canceled or errored); null when there is none. Throws when the printer cannot be asked. */
async function liveJobOf(orderId: string): Promise<LuluJobSnapshot | null> {
  const job = await luluFindJobByExternalId(orderId);
  return job && !PRINTER_NOT_LIVE.has(job.status) ? job : null;
}

/** The author hears once that the book is at the printer. Never throws. */
async function confirmOrder(orderId: string): Promise<void> {
  try {
    const order = await getOrder(orderId);
    if (!order || !order.contact_email || order.status === "refunded" || !order.printer_order_id) return;
    if (!(await markNotified(orderId, "confirmed"))) return;
    const result = await sendPrintOrderConfirmed({
      to: order.contact_email,
      title: order.book_title,
      orderId: order.id,
      deliveryNote: deliveryNote(order),
      bookId: order.book_id,
    });
    if (!result.sent) console.error("print confirmation email not sent", orderId, result.reason);
  } catch (error) {
    console.error("print submit: confirmation email failed", orderId, failureCode(error));
  }
}

/**
 * A paid order out of attempts whose refund waits on a printer that cannot
 * be asked (wrong Lulu keys, Lulu down): nothing is refunded on a guess, so
 * without this the author would wait with no book and no money back, and
 * nobody would know. Told once per order. Never throws.
 */
async function alertPrinterUnreachable(order: PrintOrderRow, error: unknown): Promise<void> {
  if (!(await markNotified(order.id, "printer_unreachable").catch(() => false))) return;
  /* A refused login (wrong or revoked keys), not a Lulu outage: an outage
     at the token endpoint also reads "lulu_auth_5xx", but is retryable. */
  const login = error instanceof LuluError && !error.retryable && (error.status === 400 || error.status === 401 || error.status === 403);
  await alertFounder(order.id, order.book_title, "A paid order is stuck: the printer cannot be reached", [
    `Lulu answered: ${failureCode(error)}`,
    login
      ? "Lulu refused our login: check LULU_CLIENT_KEY, LULU_CLIENT_SECRET and LULU_API_BASE on Vercel (Production), then redeploy."
      : "Lulu did not answer. Check status.lulu.com.",
    "Nothing was refunded yet. Once Lulu answers again, the next sweep refunds the author (or picks up the job if it exists). If it stays stuck, refund the author in Stripe.",
  ]);
}

/** Tells the founder about an order that needs a person. Never throws. */
async function alertFounder(orderId: string, title: string, problem: string, details: (string | null)[]): Promise<void> {
  console.error("print order needs attention", orderId, problem);
  try {
    const result = await sendPrintOrderAlert({ orderId, title, problem, details });
    if (!result.sent) console.error("print alert email not sent", orderId, result.reason);
  } catch (error) {
    console.error("print alert email failed", orderId, failureCode(error));
  }
}

/**
 * An order refunded outside refundPrintOrder (by hand in Stripe, or while
 * a submission was running) whose printer job may still be live: the job
 * is looked up and canceled when Lulu still allows it. Never throws; when
 * the printer cannot be asked, the sweep tries again (refunded orders with
 * an open job stay on its list).
 */
export async function cancelPrinterJobOf(orderId: string): Promise<void> {
  try {
    const order = await getOrder(orderId);
    if (!order || order.status !== "refunded") return;
    const jobId = order.printer_order_id ?? (await luluFindJobByExternalId(order.id))?.id ?? null;
    if (!jobId) return;
    await handlePrinterSnapshot(await luluGetPrintJob(jobId), { fresh: true });
  } catch (error) {
    console.error("print cancel after refund failed", orderId, failureCode(error));
  }
}

/**
 * A refunded order whose printer job is still open: cancel it while Lulu
 * allows it. Once it is printing it can no longer be stopped: the book will
 * ship although the money was returned, so the founder is told once.
 */
/** Lulu's bill above this share of what the author paid leaves too little for Stripe's fee and us. */
const PRINTER_COST_ALERT_SHARE = 0.8;

/**
 * Compares Lulu's bill for a job (print, shipping and the tax Lulu adds,
 * known from UNPAID on) with what the author paid, and tells the founder
 * once when it eats nearly all of it: a remote address, a production price
 * above the sandbox's. Nothing is stopped: the author paid and gets the
 * book. Never throws.
 */
async function checkPrinterCost(order: PrintOrderRow, snapshot: LuluJobSnapshot): Promise<void> {
  const cost = snapshot.totalCostInclTax;
  if (cost === null || !snapshot.currency) return;
  if (snapshot.currency.toLowerCase() !== order.currency) {
    /* Never compared across currencies; said in the logs so a Lulu account
       billing in one currency does not silently switch the check off. */
    console.warn("print cost check skipped: Lulu bills in another currency", order.id, snapshot.currency, order.currency);
    return;
  }
  const paid = order.total_amount ?? order.book_amount + order.shipping_amount;
  if (paid <= 0 || Math.round(cost * 100) <= paid * PRINTER_COST_ALERT_SHARE) return;
  try {
    if (!(await markNotified(order.id, "thin_margin"))) return;
  } catch (error) {
    console.error("print cost check: could not mark the alert", order.id, failureCode(error));
    return;
  }
  await alertFounder(order.id, order.book_title, "An order costs nearly what the author paid", [
    `Lulu bills ${formatMoney(Math.round(cost * 100), order.currency)} (tax included) for printer job ${snapshot.id}; the author paid ${formatMoney(paid, order.currency)}.`,
    `Shipping to ${order.shipping_address?.country ?? order.shipping_country}${order.shipping_address?.state ? ` (${order.shipping_address.state})` : ""}, ${order.page_count} pages. The book still ships. If this repeats, the prices in catalog.ts need a look.`,
  ]);
}

async function settleRefundedJob(order: PrintOrderRow, snapshot: LuluJobSnapshot): Promise<void> {
  const status = snapshot.status;
  if (PRINTER_NOT_LIVE.has(status) || status === "SHIPPED" || status === "DELIVERED") {
    if (status === "SHIPPED" || status === "DELIVERED") {
      if (await markNotified(order.id, "cancel_failed").catch(() => false)) {
        await alertFounder(order.id, order.book_title, "A refunded order shipped", [
          `The printer job ${snapshot.id} is ${status}: the author was refunded and still gets the book.`,
        ]);
      }
    }
    return;
  }
  /* Lulu is charging our account and refuses a cancel for now; the job is
     cancelable again in a few minutes, and the sweep keeps asking. */
  if (status === PRINTER_PAYING) return;
  if (PRINTER_CANCELABLE.has(status)) {
    let canceled: boolean;
    try {
      canceled = await luluCancelPrintJob(snapshot.id);
    } catch (error) {
      // Lulu unreachable: the sweep asks again while the job stays open.
      console.error("print cancel after refund: printer unreachable", order.id, snapshot.id, failureCode(error));
      return;
    }
    if (canceled) return;
  }
  if (await markNotified(order.id, "cancel_failed").catch(() => false)) {
    await alertFounder(order.id, order.book_title, "A refunded order could not be canceled", [
      `The printer job ${snapshot.id} is ${status} and Lulu would not cancel it: the book will print and ship although the author was refunded.`,
      "Contact Lulu support with the job number if it can still be stopped.",
    ]);
  }
}

/* ------------------------------------------------------------------ */
/* Refunds                                                             */
/* ------------------------------------------------------------------ */

/** The refund email's explanation, from our internal reason code. */
function refundSentence(reason: string): string {
  switch (reason) {
    case "printer_rejected":
      return "Our print partner could not print this book, so we've canceled the order.";
    case "printer_canceled":
      return "Our print partner canceled the print job, so nothing will ship.";
    case "printer_refused":
      return "Our print partner could not accept this order (most often because of the shipping address), so we've canceled it.";
    case "book_missing":
      return "The book was deleted before it could be printed, so we've canceled the order.";
    case "book_changed":
      return "The book changed after the order was placed, so we couldn't print the version you paid for. We've canceled the order.";
    case "address_missing":
      return "We didn't receive a complete shipping address for this order, so we've canceled it.";
    default:
      return "We couldn't get your book printed after several tries, so we've canceled the order.";
  }
}

function isAlreadyRefunded(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "charge_already_refunded";
}

/**
 * Gives the money back, in full, for an order that will not ship: the
 * printer job is canceled first (when there is one and it is not printing
 * yet), then Stripe refunds with an idempotency key, then the order is
 * marked and the author emailed once. Never throws: logs and leaves the
 * order as it was when a step fails, so the next trigger tries again.
 *
 * A job that is already printing cannot be canceled; refunding it would
 * ship a free book, so the refund is held and logged for a human instead.
 */
export async function refundPrintOrder(orderId: string, reason: string): Promise<void> {
  try {
    const order = await getOrder(orderId);
    if (!order) return;

    if (order.status === "shipped" || order.status === "delivered") {
      console.error("print refund skipped: the order has shipped", orderId, reason);
      return;
    }
    /* An order the printer has accepted is refunded only because the
       printer itself refused or canceled it; any other caller is working
       from an old reading of the order. */
    if ((order.status === "submitted" || order.status === "in_production") && reason !== "printer_rejected" && reason !== "printer_canceled") {
      console.error("print refund skipped: the order is at the printer", orderId, order.status, reason);
      return;
    }

    if (order.status !== "refunded") {
      const jobId = order.printer_order_id ?? (await luluFindJobByExternalId(order.id))?.id ?? null;
      if (jobId) {
        const job = await luluGetPrintJob(jobId).catch(() => null);
        /* Lulu refuses a cancel while it charges our account: held without
           an alert, the sweep tries again in 10 minutes. */
        if (job?.status === PRINTER_PAYING) {
          console.error("print refund held: the printer is charging for the job, retried later", orderId, jobId, reason);
          return;
        }
        if (!job || !PRINTER_DEAD.has(job.status)) {
          const canceled = await luluCancelPrintJob(jobId);
          if (!canceled) {
            console.error("print refund held: the printer job could not be canceled", orderId, jobId, reason);
            if (await markNotified(order.id, "cancel_failed")) {
              await alertFounder(order.id, order.book_title, "A refund is on hold", [
                `The order should be refunded (${reason}), but printer job ${jobId} could not be canceled: it is probably printing already.`,
                "Nothing was refunded. Check the job with Lulu, then refund the author in Stripe if it will not ship.",
              ]);
            }
            return;
          }
        }
      }

      if (!order.stripe_payment_intent_id) {
        console.error("print refund held: no payment intent on the order", orderId, reason);
        return;
      }
      try {
        await getStripe().refunds.create(
          {
            payment_intent: order.stripe_payment_intent_id,
            metadata: { kind: "print_order", order_id: order.id, reason },
          },
          { idempotencyKey: `print-refund-${order.id}` },
        );
      } catch (error) {
        if (!isAlreadyRefunded(error)) throw error;
      }
      await markRefunded(order.id, reason);
    }

    if (order.contact_email && (await markNotified(order.id, "refunded"))) {
      const amount = order.total_amount ?? order.book_amount + order.shipping_amount;
      const result = await sendPrintOrderRefunded({
        to: order.contact_email,
        title: order.book_title,
        amountLabel: formatMoney(amount, order.currency),
        reason: refundSentence(reason),
        bookId: order.book_id,
      });
      if (!result.sent) console.error("print refund email not sent", orderId, result.reason);
    }
  } catch (error) {
    console.error("print refund failed", orderId, reason, failureCode(error));
  }
}

/* ------------------------------------------------------------------ */
/* Printer status                                                      */
/* ------------------------------------------------------------------ */

/**
 * What the printer says about a job (webhook or poll) → our order: status
 * forwards, the shipped email once, a refund when the printer refused or
 * canceled. Database errors are thrown (the Lulu webhook answers 500 and
 * is delivered again); refunds and emails never throw.
 */
export async function handlePrinterSnapshot(
  snapshot: LuluJobSnapshot,
  /** True when the snapshot was just read from Lulu (a poll), false for a webhook. */
  options: { fresh?: boolean } = {},
): Promise<void> {
  let order = await findOrderByPrinterJob(snapshot.id);
  if (!order && snapshot.externalId && UUID.test(snapshot.externalId)) {
    order = await getOrder(snapshot.externalId);
    /* Ours by external id, but the order already has another job: a
       duplicate made by a retry. Never adopted. Canceled while Lulu still
       allows it (nothing printed yet), so the book is not printed and
       billed twice; otherwise a person is told once. */
    if (order?.printer_order_id && order.printer_order_id !== snapshot.id) {
      console.error("printer job for an order that has another job", order.id, snapshot.id, snapshot.status);
      if (PRINTER_NOT_LIVE.has(snapshot.status)) return;
      /* Being charged: cancelable again at its next status, which Lulu reports too. */
      if (snapshot.status === PRINTER_PAYING) return;
      let canceled = false;
      if (PRINTER_CANCELABLE.has(snapshot.status)) {
        try {
          canceled = await luluCancelPrintJob(snapshot.id);
        } catch (error) {
          console.error("print duplicate job: cancel failed", order.id, snapshot.id, failureCode(error));
        }
      }
      if (!canceled && (await markNotified(order.id, "duplicate_job"))) {
        await alertFounder(order.id, order.book_title, "The printer has a second job for this order", [
          `Printer job ${snapshot.id} (${snapshot.status}) duplicates job ${order.printer_order_id}, and it could not be canceled automatically.`,
          "Cancel it in the Lulu dashboard if it has not printed yet, so the book is not printed and billed twice.",
        ]);
      }
      return;
    }
  }
  if (!order) {
    console.warn("printer job without an order", snapshot.id, snapshot.status);
    return;
  }

  const { order: updated } = await applyPrinterSnapshot(order, snapshot);

  /* Refunded (by us or by hand in Stripe) while the job lives on: stop it. */
  if (updated.status === "refunded") {
    await settleRefundedJob(updated, snapshot);
    return;
  }

  if (PRINTER_DEAD.has(snapshot.status)) {
    if (updated.status !== "shipped" && updated.status !== "delivered") {
      await refundPrintOrder(updated.id, snapshot.status === "REJECTED" ? "printer_rejected" : "printer_canceled");
    }
    return;
  }

  /* A problem in production: Lulu may fix it or reprint, so no automatic
     refund; a person follows it up with Lulu (and the card says so). */
  if (snapshot.status === "ERROR") {
    if (await markNotified(updated.id, "printer_error")) {
      await alertFounder(updated.id, updated.book_title, "The printer reported an error", [
        `Printer job ${snapshot.id} is in ERROR${snapshot.statusMessage ? `: ${snapshot.statusMessage}` : "."}`,
        "Ask Lulu support whether they will reprint it. If not, refund the author in Stripe (the printer job is then canceled automatically if it still can be).",
      ]);
    }
    return;
  }

  await checkPrinterCost(updated, snapshot);

  /* Paid by the author but not moving at the printer. Every job passes
     through UNPAID for a few minutes while Lulu charges our Lulu account;
     still UNPAID after two hours means that charge failed (missing or
     declined card), and the job would wait forever. Any other
     pre-production status after 12 hours is reported too. Judged only on a
     status just read from Lulu (a poll), never on a webhook, which may be a
     late redelivery of a step the job has already left. No automatic
     refund: the fix is usually on the Lulu account, and the book then
     prints. */
  const submittedAt = updated.submitted_at ? Date.parse(updated.submitted_at) : NaN;
  const waitedMs = Number.isNaN(submittedAt) ? 0 : Date.now() - submittedAt;
  const stuck =
    options.fresh === true &&
    updated.status === "submitted" &&
    PRINTER_BEFORE_PRODUCTION.has(snapshot.status) &&
    waitedMs > (snapshot.status === "UNPAID" ? PRINTER_UNPAID_AFTER_MS : PRINTER_STUCK_AFTER_MS);
  if (stuck) {
    if (await markNotified(updated.id, "printer_stuck")) {
      await alertFounder(updated.id, updated.book_title, "The order is not moving at the printer", [
        `Printer job ${snapshot.id} is still ${snapshot.status}${snapshot.statusMessage ? `: ${snapshot.statusMessage}` : "."}`,
        snapshot.status === "UNPAID"
          ? "UNPAID: Lulu could not charge the Lulu account. Check the payment method in the Lulu dashboard; the job then goes to print."
          : "Check the job in the Lulu dashboard. If it cannot go ahead, refund the author in Stripe (the printer job is then canceled automatically).",
      ]);
    }
  }

  if (updated.status === "shipped" && updated.contact_email) {
    try {
      if (await markNotified(updated.id, "shipped")) {
        const result = await sendPrintOrderShipped({
          to: updated.contact_email,
          title: updated.book_title,
          trackingUrl: updated.tracking?.urls[0] ?? null,
          carrier: updated.tracking?.carrier ?? null,
          bookId: updated.book_id,
        });
        if (!result.sent) console.error("print shipped email not sent", updated.id, result.reason);
      }
    } catch (error) {
      console.error("print shipped email failed", updated.id, failureCode(error));
    }
  }
}

/* ------------------------------------------------------------------ */
/* The order card's refresh                                            */
/* ------------------------------------------------------------------ */

function olderThan(iso: string | null, ms: number, now: number): boolean {
  if (!iso) return true;
  const at = Date.parse(iso);
  return Number.isNaN(at) || now - at > ms;
}

/** Asks the printer about one order; a failed ask still counts as a check, so it is not repeated at once. */
async function pollPrinter(order: PrintOrderRow): Promise<void> {
  try {
    const snapshot = await luluGetPrintJob(order.printer_order_id!);
    await handlePrinterSnapshot(snapshot, { fresh: true });
  } catch (error) {
    console.error("print status poll failed", order.id, failureCode(error));
    await touchChecked(order.id).catch(() => undefined);
  }
}

/** A Checkout whose webhook may have been missed: settled or closed from what Stripe says now. */
async function checkPendingCheckout(order: PrintOrderRow): Promise<string | null> {
  try {
    const session = await getStripe().checkout.sessions.retrieve(order.stripe_checkout_session_id!);
    if (session.status === "expired") {
      await markOrderExpired(session.id);
      return null;
    }
    return await settlePaidCheckout(session);
  } catch (error) {
    console.error("print checkout check failed", order.id, failureCode(error));
    return null;
  }
}

/**
 * Called by the order card's GET with the book's orders: everything that
 * would otherwise wait for a webhook or a scheduler.
 *  - printing or shipped orders whose status is more than 10 minutes old
 *    are asked of the printer (at most 3 per call);
 *  - an open Checkout older than 2 minutes is asked of Stripe (a missed
 *    webhook), and settled if it was paid;
 *  - paid, failed (after a back-off) and stuck "preparing" orders with
 *    attempts left are returned, for the route to submit in after();
 *  - an order out of attempts but not refunded (the refund failed or was
 *    held) gets its refund tried again, at most every 10 minutes.
 * Never throws: the card must load whatever the printer or Stripe say.
 */
export async function refreshOrders(orders: PrintOrderRow[]): Promise<{ toSubmit: string[] }> {
  const now = Date.now();
  const toSubmit: string[] = [];
  const work: Promise<unknown>[] = [];
  let polls = 0;
  let checkouts = 0;

  for (const order of orders) {
    switch (order.status) {
      case "refunded":
        /* Refunded with a job the printer may still cancel: asked again so it
           can be. A job the printer closed (or is printing) is left alone. */
        if (!order.printer_order_id || polls >= POLLS_PER_REFRESH) break;
        if (order.printer_status && !PRINTER_BEFORE_PRODUCTION.has(order.printer_status.toUpperCase())) break;
        if (!olderThan(order.checked_at, CHECK_EVERY_MS, now)) break;
        polls += 1;
        work.push(pollPrinter(order));
        break;
      case "submitted":
      case "in_production":
      case "shipped": {
        if (!order.printer_order_id || polls >= POLLS_PER_REFRESH) break;
        if (!olderThan(order.checked_at, CHECK_EVERY_MS, now)) break;
        if (order.status === "shipped" && order.shipped_at && now - Date.parse(order.shipped_at) > SHIPPED_POLL_FOR_MS) break;
        polls += 1;
        work.push(pollPrinter(order));
        break;
      }
      case "pending_payment": {
        if (!order.stripe_checkout_session_id || !stripeConfigured() || checkouts >= POLLS_PER_REFRESH) break;
        if (!olderThan(order.created_at, PENDING_CHECK_AFTER_MS, now)) break;
        checkouts += 1;
        work.push(
          checkPendingCheckout(order).then((id) => {
            if (id) toSubmit.push(id);
          }),
        );
        break;
      }
      case "paid": {
        if (order.attempts < MAX_ATTEMPTS) toSubmit.push(order.id);
        else work.push(retryRefund(order, now));
        break;
      }
      case "failed": {
        if (order.attempts >= MAX_ATTEMPTS) work.push(retryRefund(order, now));
        else if (olderThan(order.updated_at, RETRY_BACKOFF_MS * Math.max(1, order.attempts), now)) toSubmit.push(order.id);
        break;
      }
      case "preparing": {
        if (!olderThan(order.claimed_at, PREPARING_STALE_MS, now)) break;
        if (order.attempts < MAX_ATTEMPTS) toSubmit.push(order.id);
        else work.push(retryRefund(order, now));
        break;
      }
      default:
        break;
    }
  }

  await Promise.all(work);
  return { toSubmit: [...new Set(toSubmit)] };
}

/** One sweep at a time across all instances, and at most one every few minutes. */
const SWEEP_LEASE_KEY = "print-orders:sweep";
const SWEEP_LEASE_SECONDS = 5 * 60;
/** Submissions per sweep: each builds two PDFs, and the function has 300 s. */
const SUBMITS_PER_SWEEP = 3;

/**
 * Moves every author's open orders along, whoever's page is open: retries,
 * status polls, missed Stripe webhooks, held refunds, refunded jobs still
 * open at the printer. The order card's refresh only sees its own book,
 * and an author may never come back (or delete the book), so this runs
 * from the daily cron and, at most every 5 minutes, after any print
 * request or webhook. Never throws.
 */
export async function sweepPrintOrders(options: { force?: boolean } = {}): Promise<void> {
  try {
    if (!printAvailable()) {
      await reportOrdersLeftOpen();
      return;
    }
    if (!options.force && !(await takeSweepLease())) return;
    const rows = await listOrdersNeedingWork(25);
    if (rows.length === 0) return;
    const { toSubmit } = await refreshOrders(rows);
    for (const id of toSubmit.slice(0, SUBMITS_PER_SWEEP)) await submitPrintOrder(id);
  } catch (error) {
    console.error("print sweep failed", failureCode(error));
  }
}

/**
 * Printing is switched off (Lulu keys removed, or a Stripe/Lulu mode
 * mismatch) while authors have paid orders that have not reached the
 * printer: nothing would ever submit or refund them. A person is told once
 * per order, so they can switch printing back on or refund by hand.
 * Silent when the print tables do not exist yet or Stripe is not set up.
 */
async function reportOrdersLeftOpen(): Promise<void> {
  if (!stripeConfigured()) return;
  let rows: PrintOrderRow[];
  try {
    rows = await listOrdersNeedingWork(25);
  } catch {
    return;
  }
  for (const order of rows) {
    if (order.status !== "paid" && order.status !== "preparing" && order.status !== "failed") continue;
    if (await markNotified(order.id, "print_switched_off")) {
      await alertFounder(order.id, order.book_title, "Printing is switched off with a paid order open", [
        `The order is ${order.status} and the author has paid, but printing is off (Lulu keys missing, or Stripe and Lulu are not both live or both test).`,
        "Put the Lulu keys back so it goes to print, or refund the author in Stripe.",
      ]);
    }
  }
}

/* The rate limiter's table as a lease (the same trick as the cover draws):
   bump_rate_limit locks the key, and a window of one call expires on its
   own, so a sweep killed halfway never blocks the next one for long. */
async function takeSweepLease(): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return false;
  const { data, error } = await supabase.rpc("bump_rate_limit", {
    p_key: SWEEP_LEASE_KEY,
    p_limit: 1,
    p_window_seconds: SWEEP_LEASE_SECONDS,
  });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown } | null;
  return row?.allowed === true;
}

/**
 * An order with no attempts left that is still not refunded: the run died
 * on its last attempt, or its refund failed. The stuck "preparing" is
 * closed as failed first (only a preparing row moves), then the refund is
 * tried again; checked_at throttles this to once per 10 minutes.
 */
async function retryRefund(order: PrintOrderRow, now: number): Promise<void> {
  if (!olderThan(order.checked_at, CHECK_EVERY_MS, now)) return;
  let current: PrintOrderRow;
  try {
    await touchChecked(order.id);
    /* The row the caller read may be old: a webhook may have adopted the
       job meanwhile. Only an order that is (or just became) "failed" is
       refunded from here. */
    current = order.status === "preparing" ? await recordFailure(order.id, "stale_after_last_attempt") : ((await getOrder(order.id)) ?? order);
  } catch (error) {
    console.error("print refund retry: bookkeeping failed", order.id, failureCode(error));
    return;
  }
  if (current.status !== "failed") return;

  /* The last attempt may have reached the printer after all (a create that
     timed out on our side, a run cut short): a live job means the book is
     on its way, so it is adopted, not canceled and refunded. */
  let live: LuluJobSnapshot | null;
  try {
    live = await liveJobOf(current.id);
  } catch (error) {
    console.error("print refund retry: could not look for a live job", current.id, failureCode(error));
    await alertPrinterUnreachable(current, error);
    return;
  }
  if (live) {
    await handlePrinterSnapshot(live, { fresh: true }).catch((error) =>
      console.error("print refund retry: could not adopt the live job", current.id, failureCode(error)),
    );
    await confirmOrder(current.id);
    return;
  }
  await refundPrintOrder(current.id, current.last_error === "book_missing" || current.last_error === "book_changed" ? current.last_error : "print_failed");
}
