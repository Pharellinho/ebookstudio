import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getBookForUser } from "@/lib/books";
import { printCountry } from "@/lib/print/catalog";
import { printAvailable, printEligibility, quotePrintShipping } from "@/lib/print/process";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

/* Each quote is a call to the printer. Thirty an hour is far more than an
   author trying a few countries needs. */
const QUOTE_LIMIT = 30;
const QUOTE_WINDOW_MS = 60 * 60 * 1000;

/**
 * POST { country } → { currency, bookAmount, quotes }: the book price and
 * our shipping price per speed for that country, in its currency. Only a
 * display: the checkout quotes again on its own and never trusts these.
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!printAvailable()) return NextResponse.json({ error: "print_unavailable" }, { status: 503 });

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const country = printCountry(typeof payload === "object" && payload ? (payload as { country?: unknown }).country : null);
  if (!country) return NextResponse.json({ error: "invalid_country" }, { status: 400 });

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const eligibility = await printEligibility(book);
  if (!eligibility.eligible) return NextResponse.json({ error: eligibility.reason }, { status: 409 });

  const rate = await checkRateLimit(`print:quote:${userId}`, { limit: QUOTE_LIMIT, windowMs: QUOTE_WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  try {
    const quote = await quotePrintShipping(country, eligibility.pageCount);
    if (quote.quotes.length === 0) {
      console.error("print quote: no usable shipping option", country.code);
      return NextResponse.json({ error: "quote_failed" }, { status: 502 });
    }
    return NextResponse.json({ currency: quote.currency, bookAmount: quote.bookAmount, quotes: quote.quotes });
  } catch (error) {
    console.error("print quote failed", country.code, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "quote_failed" }, { status: 502 });
  }
}
