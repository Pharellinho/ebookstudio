"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Loader2, Package, Truck } from "lucide-react";
import { PRINT_COUNTRIES, formatMoney, printCountry, type PrintCurrency } from "@/lib/print/catalog";
import type { PrintOrderStatus, PrintOrderSummary, PrintShippingQuote } from "@/lib/print/types";
import { cn } from "@/lib/cn";

/* What GET /api/books/<id>/print answers. */
type PrintState = {
  available: boolean;
  eligible: boolean;
  reason: null | "not_coloring" | "pages_not_ready" | "no_cover";
  pictures: number;
  pageCount: number;
  bookPrice: { usd: number; eur: number };
  orders: PrintOrderSummary[];
};

type Quote = { currency: PrintCurrency; bookAmount: number; quotes: PrintShippingQuote[] };

/* Back from Stripe: the note to show, and the order to watch. */
type Arrival = { print: "success" | "cancelled" | null; orderId: string | null };

const POLL_EVERY_MS = 10_000;
/* Longer than the server's own wait (2 min) before it asks Stripe about a
   payment whose webhook is late, plus a few reads. */
const POLL_FOR_MS = 4 * 60_000;

const STATUS_LABELS: Record<PrintOrderStatus, string> = {
  pending_payment: "Waiting for payment",
  expired: "Checkout expired",
  paid: "Paid, preparing files",
  preparing: "Paid, preparing files",
  submitted: "Sent to the printer",
  in_production: "Printing",
  shipped: "Shipped",
  delivered: "Delivered",
  failed: "Problem, retrying",
  refunded: "Refunded",
  canceled: "Canceled",
};

/* An order still on its way to the printer: after a payment, the card
   keeps asking until the newest order is past these. */
const WAITING: PrintOrderStatus[] = ["pending_payment", "paid"];

const NOT_ELIGIBLE: Record<string, string> = {
  pages_not_ready: "Finish drawing every page first.",
  no_cover: "Choose a cover first.",
};

const ERRORS: Record<string, string> = {
  unauthorized: "Please sign in again.",
  checkout_expired: "That checkout has closed. Click Order to open a new one.",
  already_paid: "This order is already paid. You'll find it under Your orders below.",
  pages_not_ready: "This book isn't ready to print yet: every page needs a picture.",
  no_cover: "This book needs a cover before it can be printed.",
  invalid_country: "We can't ship to that country yet. Pick another one from the list.",
  not_eligible: "This book isn't ready to print yet: every page needs a picture and the book needs a cover.",
  print_unavailable: "Printed copies are switched off for the moment. Please try again later.",
  quote_failed: "The printer didn't answer with a shipping price. Try again in a moment.",
  rate_limited: "Too many tries in a row. Give it a few minutes and try again.",
  speed_unavailable: "That shipping speed is no longer offered. See shipping again and pick another.",
  billing_not_configured: "Payments are switched off for the moment. Please try again later.",
  billing_unavailable: "We couldn't reach our payment system. Try again in a moment.",
};

function errorMessage(status: number, code: string | undefined, fallback: string): string {
  if (status === 401) return ERRORS.unauthorized;
  if (code && ERRORS[code]) return ERRORS[code];
  if (status === 429) return ERRORS.rate_limited;
  if (status === 503) return ERRORS.print_unavailable;
  return fallback;
}

async function fetchPrintState(bookId: string): Promise<PrintState | null> {
  try {
    const res = await fetch(`/api/books/${bookId}/print`, { cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as PrintState | null;
    return json && typeof json.available === "boolean" && Array.isArray(json.orders) ? json : null;
  } catch {
    return null;
  }
}

/* Read once, on the client: a query left by Stripe's success or cancel page. */
function readArrival(): Arrival {
  if (typeof window === "undefined") return { print: null, orderId: null };
  const params = new URLSearchParams(window.location.search);
  const print = params.get("print");
  return {
    print: print === "success" || print === "cancelled" ? print : null,
    orderId: params.get("order"),
  };
}

/* A first guess at the author's country from the browser's language
   ("en-US" → US), only if we ship there. They can always change it. */
function guessCountry(): string {
  try {
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const language of languages) {
      const region = language?.split("-")[1];
      const country = region ? printCountry(region) : null;
      if (country) return country.code;
    }
  } catch {
    // No navigator details: fall through to the default.
  }
  return "US";
}

function newRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function daysLabel(quote: PrintShippingQuote): string | null {
  const { daysMin, daysMax } = quote;
  if (daysMin == null && daysMax == null) return null;
  if (daysMin != null && daysMax != null && daysMin !== daysMax) return `about ${daysMin}–${daysMax} business days`;
  const days = daysMax ?? daysMin;
  return `about ${days} business ${days === 1 ? "day" : "days"}`;
}

/* Tracking links come from the carrier through the printer: only web links are shown. */
function safeLink(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
}

/**
 * "Get it printed": a real paperback of a finished coloring book, printed to
 * order by our print partner and shipped to the author. The card only asks
 * the server: it never decides a price. The quote it shows is for the author
 * to choose; the checkout route quotes again and charges that.
 *
 * Renders nothing while it loads, when printing is switched off, or when the
 * server cannot be reached: an order card that might not work is worse than
 * no card.
 */
export function PrintOrderCard({ bookId, coverKey }: { bookId: string; coverKey?: string | null }) {
  const [state, setState] = useState<PrintState | null>(null);
  const [arrival] = useState<Arrival>(readArrival);
  const [country, setCountry] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [speed, setSpeed] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [ordering, setOrdering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watching, setWatching] = useState(arrival.print === "success");
  /* One request id per attempt (country and speed): a double click, or a
     retry after a network error, reuses it, so the server finds the order it
     already made instead of opening a second one. A new choice gets a new id. */
  const requestId = useRef<string | null>(null);
  const loadsInFlight = useRef(0);

  const load = useCallback(async (): Promise<PrintState | null> => {
    loadsInFlight.current += 1;
    try {
      return await fetchPrintState(bookId);
    } finally {
      loadsInFlight.current -= 1;
    }
  }, [bookId]);

  const apply = useCallback((next: PrintState) => {
    setState(next);
    setCountry((previous) => previous || guessCountry());
  }, []);

  /* First load, and again when the chosen cover changes (a book with no
     cover becomes printable once one is picked). An answer that arrives
     after a newer request started is dropped. */
  useEffect(() => {
    let current = true;
    void load().then((next) => {
      if (current && next) apply(next);
    });
    return () => {
      current = false;
    };
  }, [load, apply, coverKey]);

  /* Stripe's query is read once; take it off the address so a reload or a
     shared link does not show the note again. */
  useEffect(() => {
    if (!arrival.print) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("print");
      url.searchParams.delete("order");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // An address we cannot rewrite only means the note may show again.
    }
  }, [arrival.print]);

  /* Back from Stripe with the browser's back button, the page can come back
     from its cache as it was before checkout: button spinning, no order in
     the list even if it was paid. It is read again, and the author asks for
     shipping again, so a paid order shows up before any second click. */
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setOrdering(false);
      setQuote(null);
      setSpeed(null);
      /* Whatever happened at Stripe (paid, abandoned, expired), the next
         click is a new attempt, never the old checkout again. */
      requestId.current = null;
      void load().then((next) => next && apply(next));
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [load, apply]);

  /* After a payment: ask every 10 s, for two minutes at most, until the
     order is on its way to the printer. The server settles a payment whose
     webhook was missed and starts the submission on these same reads. */
  useEffect(() => {
    if (!watching) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) {
        window.clearInterval(timer);
        setWatching(false);
        return;
      }
      if (loadsInFlight.current > 0) return;
      void load().then((next) => {
        if (!next) return;
        apply(next);
        const order = (arrival.orderId && next.orders.find((item) => item.id === arrival.orderId)) || next.orders[0];
        if (order && !WAITING.includes(order.status)) {
          window.clearInterval(timer);
          setWatching(false);
        }
      });
    }, POLL_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [watching, load, apply, arrival.orderId]);

  function chooseCountry(code: string) {
    setCountry(code);
    setQuote(null);
    setSpeed(null);
    setError(null);
    requestId.current = null;
  }

  function chooseSpeed(next: string) {
    setSpeed(next);
    requestId.current = null;
  }

  async function seeShipping() {
    if (quoting || !country) return;
    setQuoting(true);
    setError(null);
    setQuote(null);
    setSpeed(null);
    requestId.current = null;
    try {
      const res = await fetch(`/api/books/${bookId}/print/quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country }),
      });
      const json = (await res.json().catch(() => null)) as (Quote & { error?: string }) | null;
      if (!res.ok || !json || !Array.isArray(json.quotes)) {
        setError(errorMessage(res.status, json?.error, "Shipping could not be priced. Try again in a moment."));
        return;
      }
      if (json.quotes.length === 0) {
        setError("The printer doesn't ship this book to that country right now. Try another country.");
        return;
      }
      setQuote({ currency: json.currency, bookAmount: json.bookAmount, quotes: json.quotes });
      setSpeed(json.quotes[0].speed);
    } catch {
      setError("Shipping could not be priced. Check your connection and try again.");
    } finally {
      setQuoting(false);
    }
  }

  const chosen = quote?.quotes.find((item) => item.speed === speed) ?? null;
  const total = quote && chosen ? quote.bookAmount + chosen.amount : null;

  async function order() {
    if (ordering || !quote || !chosen || !accepted) return;
    setOrdering(true);
    setError(null);
    if (!requestId.current) requestId.current = newRequestId();
    try {
      const res = await fetch(`/api/books/${bookId}/print/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country, speed: chosen.speed, requestId: requestId.current, acceptMadeToOrder: true }),
      });
      const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
      if (!res.ok || !json?.url) {
        setError(errorMessage(res.status, json?.error, "The checkout could not be opened. Try again in a moment."));
        setOrdering(false);
        /* That attempt is over (its checkout closed, or it was paid): the
           next click starts a new one; a paid one shows up in the list. */
        if (json?.error === "checkout_expired" || json?.error === "already_paid") requestId.current = null;
        if (json?.error === "already_paid") void load().then((next) => next && apply(next));
        return;
      }
      // The button keeps spinning while the browser leaves for Stripe.
      window.location.assign(json.url);
    } catch {
      setError("The checkout could not be opened. Check your connection and try again.");
      setOrdering(false);
    }
  }

  if (!state || !state.available || state.reason === "not_coloring") return null;

  const currency: PrintCurrency = quote?.currency ?? printCountry(country)?.currency ?? "usd";
  const bookPrice = quote?.bookAmount ?? state.bookPrice[currency];
  const watched = (arrival.orderId && state.orders.find((item) => item.id === arrival.orderId)) || state.orders[0];
  /* An unpaid checkout is not an order the author placed: it is listed
     only while it is the one being watched after a payment. */
  const stillWaiting = watching && (!watched || WAITING.includes(watched.status));
  /* The note after a payment says what is true now, whatever the order became. */
  const successNote = (() => {
    const status = watched?.status;
    if (status === "pending_payment") {
      return stillWaiting
        ? "Confirming your payment with Stripe…"
        : "Your payment is taking longer than usual to confirm. Refresh this page in a few minutes; you'll get an email once it's through.";
    }
    if (status === "refunded" || status === "canceled") {
      return "We couldn't print this order, so you've been refunded in full. Check your email for the details.";
    }
    if (status === "failed" || watched?.problem) {
      return "Payment received. There was a hiccup sending your book to the printer; we're on it and you'll get an email when it ships.";
    }
    return "Payment received. We're preparing your book for the printer; you'll get an email when it ships.";
  })();
  const successGood = watched ? !["pending_payment", "refunded", "canceled", "failed"].includes(watched.status) && !watched.problem : false;
  const listed = state.orders.filter((item) => item.status !== "pending_payment" || item.id === arrival.orderId);

  return (
    <section
      aria-labelledby={`print-${bookId}-title`}
      className="rounded-2xl border-2 border-foreground bg-surface-warm p-5 shadow-sm sm:p-6"
    >
      <p className="text-[10px] font-bold uppercase tracking-wide text-primary-strong">Printed copy</p>
      <h2 id={`print-${bookId}-title`} className="mt-1 font-display text-xl font-bold">
        Get it printed
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        A real 8.5 × 11 in paperback of this book, printed to order and shipped to your door.
      </p>
      <p className="mt-2 text-sm font-semibold">{formatMoney(bookPrice, currency)} + shipping</p>

      {arrival.print === "success" ? (
        <p
          role="status"
          className="mt-4 flex items-start gap-2 rounded-xl border border-primary/40 bg-background px-4 py-3 text-sm"
        >
          {stillWaiting ? (
            <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-primary-strong" aria-hidden="true" />
          ) : successGood ? (
            <Check className="mt-0.5 size-4 shrink-0 text-primary-strong" aria-hidden="true" />
          ) : null}
          <span>{successNote}</span>
        </p>
      ) : null}
      {arrival.print === "cancelled" ? (
        <p role="status" className="mt-4 rounded-xl border border-border bg-background px-4 py-3 text-sm text-muted-foreground">
          Checkout cancelled. Nothing was charged.
        </p>
      ) : null}

      {!state.eligible ? (
        <p className="mt-4 text-sm font-semibold text-primary-strong">
          {NOT_ELIGIBLE[state.reason ?? ""] ?? "This book isn't ready to print yet."}
        </p>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold">
              Ship to
              <select
                value={country}
                onChange={(event) => chooseCountry(event.target.value)}
                disabled={quoting || ordering}
                className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm font-normal outline-none focus:border-primary disabled:opacity-60"
              >
                {PRINT_COUNTRIES.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void seeShipping()}
              disabled={quoting || ordering || !country}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full border-2 border-foreground bg-background px-5 py-2.5 text-sm font-bold hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-60"
            >
              {quoting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Truck className="size-4" aria-hidden="true" />}
              {quoting ? "Asking the printer…" : "See shipping"}
            </button>
          </div>

          {quote ? (
            <>
              <fieldset>
                <legend className="text-xs font-semibold">Shipping</legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {quote.quotes.map((item) => {
                    const label = item.speed === "faster" ? "Faster" : "Standard";
                    const days = daysLabel(item);
                    return (
                      <label
                        key={item.speed}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-xl border bg-background px-3.5 py-3 text-sm",
                          speed === item.speed ? "border-2 border-foreground" : "border-border hover:border-primary",
                        )}
                      >
                        <input
                          type="radio"
                          name={`print-speed-${bookId}`}
                          value={item.speed}
                          checked={speed === item.speed}
                          onChange={() => chooseSpeed(item.speed)}
                          disabled={ordering}
                          className="mt-0.5 size-4 accent-[var(--color-primary)]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                            <span className="font-semibold">{label}</span>
                            <span className="font-semibold tabular-nums">{formatMoney(item.amount, quote.currency)}</span>
                          </span>
                          {days || item.traceable ? (
                            <span className="block text-xs text-muted-foreground">
                              {[days, item.traceable ? "tracked" : null].filter(Boolean).join(" · ")}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>

              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(event) => setAccepted(event.target.checked)}
                  disabled={ordering}
                  required
                  className="mt-0.5 size-4 shrink-0 accent-[var(--color-primary)]"
                />
                <span>
                  I understand this book is printed to order: it can&apos;t be returned or exchanged unless it arrives
                  damaged or misprinted.
                </span>
              </label>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                {total != null ? (
                  <p className="text-sm">
                    Total <span className="font-bold tabular-nums">{formatMoney(total, quote.currency)}</span>
                    <span className="block text-xs text-muted-foreground">
                      Book {formatMoney(quote.bookAmount, quote.currency)} + shipping{" "}
                      {formatMoney(chosen?.amount ?? 0, quote.currency)}
                    </span>
                  </p>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => void order()}
                  disabled={ordering || !accepted || total == null}
                  className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {ordering ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Package className="size-4" aria-hidden="true" />}
                  {ordering
                    ? "Opening secure checkout…"
                    : `Order — ${total != null ? formatMoney(total, quote.currency) : ""}`}
                </button>
              </div>
              {!accepted ? (
                <p className="text-xs text-muted-foreground sm:text-right">Tick the box above to order.</p>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {listed.length > 0 ? (
        <div className="mt-6 border-t border-border pt-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Your orders</h3>
          <ul className="mt-2 space-y-2" aria-live="polite">
            {listed.map((item) => {
              const trackingUrl =
                item.status === "shipped" || item.status === "delivered" ? safeLink(item.tracking?.urls?.[0]) : null;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl border border-border bg-background px-3.5 py-2.5 text-sm"
                >
                  <span className="min-w-0">
                    <span className="font-semibold">
                      {item.problem ? "Problem at the printer, we're on it" : STATUS_LABELS[item.status] ?? item.status}
                    </span>
                    {trackingUrl ? (
                      <a
                        href={trackingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-primary-strong underline-offset-4 hover:underline"
                      >
                        Track {item.tracking?.carrier ? `with ${item.tracking.carrier}` : "it"}
                        <ExternalLink className="size-3" aria-hidden="true" />
                        <span className="sr-only">(opens in a new tab)</span>
                      </a>
                    ) : null}
                    <span className="block text-xs text-muted-foreground">
                      {[formatDate(item.createdAt), item.speed, printCountry(item.country)?.name ?? item.country]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <span className="font-semibold tabular-nums">{formatMoney(item.total, item.currency)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
