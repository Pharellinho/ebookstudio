import { NextResponse, after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getBookForUser } from "@/lib/books";
import { BOOK_PRICE } from "@/lib/print/catalog";
import { listOrdersForBook, summarizeOrder } from "@/lib/print/orders";
import { printAvailable, printEligibility, refreshOrders, submitPrintOrder, sweepPrintOrders } from "@/lib/print/process";
import type { PrintOrderRow } from "@/lib/print/types";

type Params = { params: Promise<{ id: string }> };

/* Submissions started from here run in after(): building and sending the
   files of a 40-picture book takes a while. after() lives as long as the
   function does. */
export const maxDuration = 300;

/* The card waits at most this long for the printer and Stripe before it
   answers with what the database says; the refresh keeps going in after(). */
const REFRESH_WAIT_MS = 6_000;

/**
 * GET → what the "Get it printed" card needs: whether printing is offered
 * at all, whether this book can be printed, the book price, and the
 * book's past orders.
 *
 * It is also where this book's orders move when no webhook moved them:
 * opening the card retries a failed submission, asks the printer for news,
 * and settles a Checkout whose webhook was missed. The sweep does the same
 * for every author's orders.
 */
export async function GET(_request: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const available = printAvailable();
  const eligibility = await printEligibility(book);

  let orders: PrintOrderRow[] = [];
  try {
    orders = await listOrdersForBook(book.id, userId);
  } catch (error) {
    /* Printing switched off (or its tables missing in this environment):
       the card is hidden anyway. Switched on, a card without its orders
       could invite a second order of the same book, so it fails instead. */
    console.error("print orders read failed", error instanceof Error ? error.message : error);
    if (available) return NextResponse.json({ error: "orders_unavailable" }, { status: 503 });
  }

  /* Every author's open orders, at most every 5 minutes: this card is one
     of the few things that run often, and the cron only runs daily. */
  if (available) after(() => sweepPrintOrders());

  if (available && orders.length > 0) {
    const refresh = refreshOrders(orders);
    after(async () => {
      const { toSubmit } = await refresh;
      for (const orderId of toSubmit) await submitPrintOrder(orderId);
    });
    await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS))]);
    try {
      orders = await listOrdersForBook(book.id, userId);
    } catch (error) {
      console.error("print orders re-read failed", error instanceof Error ? error.message : error);
    }
  }

  return NextResponse.json({
    available,
    eligible: available && eligibility.eligible,
    reason: eligibility.reason,
    pictures: eligibility.pictures,
    pageCount: eligibility.pageCount,
    bookPrice: { usd: BOOK_PRICE.usd, eur: BOOK_PRICE.eur },
    orders: orders.map(summarizeOrder),
  });
}
