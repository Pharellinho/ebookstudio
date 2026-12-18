import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  RegenUnavailableError,
  failChapterRewrite,
  finishChapterRewrite,
  getBookForUser,
  getChapter,
  listChapters,
  startChapterRewrite,
} from "@/lib/books";
import { CHAPTER_REWRITE_CREDITS } from "@/lib/billing/plans";
import { readBilling } from "@/lib/billing/subscription";
import { openaiConfigured } from "@/lib/generation/openai";
import { REWRITE_INSTRUCTION_MAX } from "@/lib/generation/prompts";
import { writeCheckedChapter } from "@/lib/generation/run";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string; chapterId: string }> };

/* One chapter, one model call: about a minute, two on a slow day. */
export const maxDuration = 300;

/* The model gets this long, then the call is cut and the credits refunded,
   leaving the route time to settle before the platform cuts it. */
const MODEL_DEADLINE_MS = maxDuration * 1000 - 45_000;
/* Below this a chapter would rarely fit: refuse before charging, the way
   the generate route refuses below MIN_CHAPTER_MS. */
const MIN_MODEL_MS = 90_000;

const CHAPTER_REGEN_LIMIT = 20;
const CHAPTER_REGEN_WINDOW_MS = 60 * 60 * 1000;

const REQUEST_ID = /^[A-Za-z0-9-]{8,80}$/;

function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, ...extra }, { status });
}

/**
 * POST { requestId, baseUpdatedAt, instruction? } → { body, updatedAt, charged, balance, hasPrevious }
 *
 * Regenerates one chapter of a finished ebook (Pro, CHAPTER_REWRITE_CREDITS).
 * The charge and the claim on the chapter are one database step; the new
 * text and the old one (kept as the chapter's previous version) are saved
 * in another. A call that fails or runs out of time gives the credits back;
 * one the platform kills is refunded once its lock expires (see
 * settleExpiredRewrites). Not tied to the page's connection: leaving the
 * page does not stop it, and the new version is there on return.
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) return fail("forbidden", 403);
  const { userId } = await auth();
  if (!userId) return fail("unauthorized", 401);

  const { id, chapterId } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return fail("not_found", 404);

  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const input = payload && typeof payload === "object" ? payload : {};
  const requestId = input.requestId;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return fail("invalid_request", 400);
  const base = input.baseUpdatedAt;
  if (typeof base !== "string" || base.length > 64 || !Number.isFinite(Date.parse(base))) {
    return fail("invalid_version", 400);
  }
  let instruction: string | undefined;
  if (input.instruction !== undefined && input.instruction !== null) {
    if (typeof input.instruction !== "string") return fail("invalid_instruction", 400);
    const trimmed = input.instruction.trim();
    if (trimmed.length > REWRITE_INSTRUCTION_MAX) return fail("invalid_instruction", 400);
    instruction = trimmed || undefined;
  }

  if (MODEL_DEADLINE_MS < MIN_MODEL_MS) {
    console.error(`chapter regenerate: maxDuration is ${maxDuration}s, too short. Set it back to 300.`);
    return fail("call_too_short", 503);
  }
  if (!openaiConfigured()) return fail("openai_not_configured", 503);
  if (book.format_slug === "coloring-book") return fail("not_an_ebook", 400);

  const chapter = await getChapter(chapterId);
  if (!chapter || chapter.book_id !== book.id) return fail("not_found", 404);
  // Before migration 0018 the column is absent from the row: nothing can be claimed.
  if (!("rewrite_op" in chapter)) return fail("regen_unavailable", 503);

  let plan: string;
  try {
    plan = (await readBilling(userId)).plan;
  } catch (error) {
    console.error("chapter regenerate: billing read failed", error);
    return fail("server_unavailable", 503);
  }
  if (plan !== "pro") return fail("upgrade_required", 402);

  const op = `rewrite:${book.id}:${chapter.id}:${requestId}`;

  const rate = await checkRateLimit(`books:chapter-regen:${userId}`, {
    limit: CHAPTER_REGEN_LIMIT,
    windowMs: CHAPTER_REGEN_WINDOW_MS,
  });
  if (!rate.ok) return fail("rate_limited", 429);

  let started: Awaited<ReturnType<typeof startChapterRewrite>>;
  try {
    started = await startChapterRewrite({
      bookId: book.id,
      chapterId: chapter.id,
      userId,
      op,
      amount: CHAPTER_REWRITE_CREDITS,
      baseUpdatedAt: base,
      meta: { format: book.format_slug, chapter: chapter.position + 1, title: chapter.title },
    });
  } catch (error) {
    if (error instanceof RegenUnavailableError) return fail("regen_unavailable", 503);
    console.error("start_chapter_rewrite failed", error);
    return fail("retry_same", 500);
  }

  switch (started.outcome) {
    case "claimed":
      break;
    case "in_progress":
      return fail("in_progress", 409);
    case "done": {
      const current = await getChapter(chapter.id);
      return NextResponse.json({
        body: current?.body ?? started.body ?? "",
        updatedAt: current?.updated_at ?? started.updatedAt,
        hasPrevious: Boolean(current?.previous_body),
        replayed: true,
      });
    }
    case "spent":
      return fail("request_spent", 409);
    case "busy":
      return fail(book.regen_op || book.status !== "ready" ? "generating" : "busy", 409);
    case "conflict":
      return fail("conflict", 409, { updatedAt: started.updatedAt });
    case "insufficient":
      return fail("insufficient_credits", 402, { cost: CHAPTER_REWRITE_CREDITS, balance: started.balance });
    case "not_found":
    default:
      return fail("not_found", 404);
  }

  const claimedAt = started.updatedAt ?? base;
  const refund = () =>
    failChapterRewrite(userId, chapter.id, op, "chapter_rewrite_failed").catch((error) => {
      // The lock expires and settleExpiredRewrites refunds it later, once.
      console.error("chapter regenerate: refund failed", error);
      return 0;
    });

  /* Its own deadline, not the page's connection: the author may leave. */
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), MODEL_DEADLINE_MS);
  let body = "";
  try {
    const chapters = await listChapters(book.id);
    const outlineChapter = book.outline?.chapters?.[chapter.position];
    const previousTitles = chapters
      .filter((item) => item.position < chapter.position)
      .map((item) => item.title);
    /* Checked for fields to fill in and words to the author, and written
       once more if needed, within the same deadline and for no more credit. */
    const written = await writeCheckedChapter(
      {
        idea: book.idea,
        formatSlug: book.format_slug,
        bookTitle: book.title ?? book.outline?.title ?? "Untitled book",
        chapterTitle: chapter.title,
        chapterSummary: outlineChapter?.summary ?? "",
        chapterIndex: chapter.position,
        chapterTotal: Math.max(chapters.length, book.outline?.chapters?.length ?? 0, chapter.position + 1),
        previousTitles,
        authorNote: instruction,
        signal: deadline.signal,
      },
      { subject: `${book.idea}\n${book.title ?? book.outline?.title ?? ""}` },
    );
    if (!written.complete) throw new Error("chapter regeneration ran out of time");
    body = written.body;
    // An empty answer is not a chapter: it must never replace one.
    if (!body.trim()) throw new Error("empty chapter from the model");
  } catch (error) {
    clearTimeout(timer);
    console.error("chapter regenerate failed", error);
    const refunded = await refund();
    return fail("regen_failed", 502, { refunded });
  }
  clearTimeout(timer);

  let finished: Awaited<ReturnType<typeof finishChapterRewrite>>;
  try {
    finished = await finishChapterRewrite(chapter.id, op, claimedAt, body);
  } catch (error) {
    console.error("finish_chapter_rewrite failed", error);
    const refunded = await refund();
    return fail("regen_failed", 502, { refunded });
  }

  if (finished.outcome === "saved") {
    return NextResponse.json({
      body,
      updatedAt: finished.updatedAt,
      charged: CHAPTER_REWRITE_CREDITS,
      balance: started.balance,
      hasPrevious: true,
    });
  }
  if (finished.outcome === "kept_yours") {
    /* The author saved this chapter meanwhile: their text stays, and the new
       version waits one click away ("Switch to the new version"). */
    const current = await getChapter(chapter.id);
    return NextResponse.json({
      body: current?.body ?? "",
      updatedAt: current?.updated_at ?? finished.updatedAt,
      kept: true,
      charged: CHAPTER_REWRITE_CREDITS,
      balance: started.balance,
      hasPrevious: true,
    });
  }
  // "lost": the lock expired and was settled elsewhere (refunded there, if at all).
  const refunded = await refund();
  return fail("busy", 409, { refunded });
}
