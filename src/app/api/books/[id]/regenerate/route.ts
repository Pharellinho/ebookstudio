import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  RegenUnavailableError,
  chaptersMatchOutline,
  endBookRegeneration,
  getBookForUser,
  listChapters,
  startBookRegeneration,
} from "@/lib/books";
import { creditsForRegeneration } from "@/lib/billing/plans";
import { readBilling } from "@/lib/billing/subscription";
import { openaiConfigured } from "@/lib/generation/openai";
import { maxChaptersForFormat } from "@/lib/outline";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

/* Database work only: the writing itself happens in the generate route. */
export const maxDuration = 60;

const REGEN_LIMIT = 6;
const REGEN_WINDOW_MS = 60 * 60 * 1000;

/* The page's own id for this regeneration, minted when the confirmation
   opens and reused on retries: same id, same charge. */
const REQUEST_ID = /^[A-Za-z0-9-]{8,80}$/;

function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, ...extra }, { status });
}

/**
 * POST { requestId } → { ok, bookId, cost, balance }
 *
 * Regenerates a finished ebook (Pro): the title, outline, cover and theme
 * stay, every chapter is written again. One database function checks the
 * book, takes the credits and arms the book, so a double click, a retry or
 * a replay can never charge twice or start twice. The page then opens
 * /create?resume=<id>&start=1, where the usual writing screen runs it.
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) return fail("forbidden", 403);
  const { userId } = await auth();
  if (!userId) return fail("unauthorized", 401);

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return fail("not_found", 404);

  const payload = (await request.json().catch(() => null)) as { requestId?: unknown } | null;
  const requestId = payload && typeof payload === "object" ? payload.requestId : null;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return fail("invalid_request", 400);

  if (!openaiConfigured()) return fail("openai_not_configured", 503);
  /* A coloring book's pages are redrawn one by one in its own studio. */
  if (book.format_slug === "coloring-book") return fail("not_an_ebook", 400);
  // Before migration 0018 the column is absent from the row: nothing can be armed.
  if (!("regen_op" in book)) return fail("regen_unavailable", 503);

  let plan: string;
  try {
    plan = (await readBilling(userId)).plan;
  } catch (error) {
    console.error("regenerate: billing read failed", error);
    return fail("server_unavailable", 503);
  }
  if (plan !== "pro") return fail("upgrade_required", 402);

  const cost = creditsForRegeneration(book.format_slug);
  if (cost === null) return fail("invalid_format", 400);

  const op = `regen:${book.id}:${requestId}`;

  /* Cheap checks first: no money moves on any of them. */
  if (book.regen_op === op) {
    return NextResponse.json({ ok: true, bookId: book.id, cost, replayed: true });
  }
  if (book.status !== "ready" || book.regen_op) return fail("generating", 409);
  const chapters = await listChapters(book.id);
  /* The generate route writes from the outline. A book whose chapter rows
     no longer line up with it would have its chapters replaced, not
     rewritten, so it is never armed. */
  if (!chaptersMatchOutline(chapters, book.outline)) return fail("outline_mismatch", 409);
  if ((book.outline?.chapters.length ?? 0) > maxChaptersForFormat(book.format_slug)) {
    return fail("invalid_outline", 400);
  }

  const rate = await checkRateLimit(`books:regen:${userId}`, {
    limit: REGEN_LIMIT,
    windowMs: REGEN_WINDOW_MS,
  });
  if (!rate.ok) return fail("rate_limited", 429);

  let started: Awaited<ReturnType<typeof startBookRegeneration>>;
  try {
    started = await startBookRegeneration({
      bookId: book.id,
      userId,
      op,
      amount: cost,
      meta: { format: book.format_slug, chapters: chapters.length },
    });
  } catch (error) {
    if (error instanceof RegenUnavailableError) return fail("regen_unavailable", 503);
    /* One transaction: it either fully happened or did not. A retry with
       the same id answers "held" (armed) or arms it now. */
    console.error("start_book_regeneration failed", error);
    return fail("retry_same", 500);
  }

  switch (started.outcome) {
    case "armed":
    case "held":
      return NextResponse.json({ ok: true, bookId: book.id, cost, balance: started.balance });
    case "spent":
      return fail("request_spent", 409);
    case "busy":
    case "empty":
      return fail("generating", 409);
    case "insufficient":
      return fail("insufficient_credits", 402, { cost, balance: started.balance });
    case "not_found":
    default:
      return fail("not_found", 404);
  }
}

/**
 * DELETE {} → { cancelled, kept, refunded } | { restored, refunded }
 *
 * Ends a regeneration that is not running. A paused one is cancelled: the
 * chapters already rewritten keep their new text, the others get their
 * earlier text back, and the credits come back only if Scribe never started.
 * A failed one (its automatic rollback could not run) is put back exactly
 * as it was and refunded. While a run still holds the book the answer is
 * 409 "generating": the page stops it first, then asks again.
 */
export async function DELETE(request: Request, { params }: Params) {
  if (!originAllowed(request)) return fail("forbidden", 403);
  const { userId } = await auth();
  if (!userId) return fail("unauthorized", 401);

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return fail("not_found", 404);
  if (!book.regen_op) return fail("not_regenerating", 409);

  try {
    if (book.status === "failed") {
      const result = await endBookRegeneration(book.id, userId, book.regen_op, "rollback", null);
      if (result.newChapters < 0) return fail("generating", 409);
      return NextResponse.json({ restored: true, refunded: result.refunded });
    }
    const result = await endBookRegeneration(book.id, userId, book.regen_op, "cancel", null);
    if (result.newChapters < 0) return fail("generating", 409);
    return NextResponse.json({ cancelled: true, kept: result.newChapters, refunded: result.refunded });
  } catch (error) {
    if (error instanceof RegenUnavailableError) return fail("regen_unavailable", 503);
    console.error("end_book_regeneration failed", error);
    return fail("server_unavailable", 500);
  }
}
