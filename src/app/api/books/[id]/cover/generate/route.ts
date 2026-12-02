import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getBookForUser, reserveCoverRun, updateBook, type BookRow } from "@/lib/books";
import { COVER_RUN_CREDITS } from "@/lib/billing/plans";
import { refundCredits, spendCredits } from "@/lib/billing/credits";
import { loadBilling } from "@/lib/billing/subscription";
import {
  COVER_AUTHOR_MAX,
  COVER_RUN_CAP,
  COVERS_PER_RUN,
  type CoverCandidate,
} from "@/lib/cover-rules";
import {
  TIMED_OUT,
  appendCoverCandidates,
  claimCoverDraw,
  coverDrawKey,
  coverDrawsInProgress,
  releaseCoverDraw,
  signCoverArtMany,
  untilDeadline,
  uploadCoverArt,
} from "@/lib/covers";
import {
  DEV_SINGLE_VARIANT,
  coverBrief,
  coverDirections,
  coverPrompt,
  fallbackCoverBrief,
  generateCover,
  COVER_MIME,
  coverSizeFor,
} from "@/lib/generation/cover-art";
import { openaiConfigured } from "@/lib/generation/openai";
import { getFormat } from "@/lib/generation/prompts";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

/* Three high-quality images in production can pass two minutes; a run cut
   off after it was paid for would lose its covers. Same ceiling as generate. */
export const maxDuration = 300;

/* The run stops waiting for images this long after the request started:
   the rest of maxDuration is kept for the refund, the answer and letting go
   of the "drawing" mark, which a killed function would never get to. */
const DRAW_DEADLINE_MS = 250_000;
const BRIEF_BUDGET_MS = 45_000;

const RUN_LIMIT = 5;
const RUN_WINDOW_MS = 60 * 60 * 1000;

/**
 * POST { author } → { candidates, chosen, runs, remaining }
 *
 * One run = three complete covers, title and author drawn into the picture,
 * in three different directions. The run is spent before the model is
 * called, so a dropped connection cannot be a way around the cap.
 *
 * 409 "cover_drawing": a run of this book is still drawing (started in
 * another tab, or before a reload). Its covers are coming; a second paid run
 * now is refused rather than sold.
 */
export async function POST(request: Request, { params }: Params) {
  const startedAt = Date.now();
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (!openaiConfigured()) {
    return NextResponse.json({ error: "openai_not_configured" }, { status: 503 });
  }

  const format = getFormat(book.format_slug);
  if (!format) {
    return NextResponse.json({ error: "invalid_format" }, { status: 400 });
  }

  const runs = book.cover_runs ?? 0;
  if (runs >= COVER_RUN_CAP) {
    return NextResponse.json({ error: "cover_cap" }, { status: 429 });
  }

  /* The latest run is still drawing: whatever page sent this did not know
     (the coloring page, a tab opened before it started). Checked before the
     hourly limit, so being told "wait" costs none of it. */
  if ((await coverDrawsInProgress(book.id, runs)).run) {
    return NextResponse.json({ error: "cover_drawing", runs }, { status: 409 });
  }

  const rate = await checkRateLimit(`books:cover-run:${userId}`, {
    limit: RUN_LIMIT,
    windowMs: RUN_WINDOW_MS,
  });
  if (!rate.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    // The body may be empty; the author name then comes from the book.
  }
  const input = typeof payload === "object" && payload ? (payload as Record<string, unknown>) : {};

  const authorRaw = typeof input.author === "string" ? input.author.trim() : (book.cover_author ?? "");
  if (!authorRaw || authorRaw.length > COVER_AUTHOR_MAX) {
    return NextResponse.json({ error: "invalid_author" }, { status: 400 });
  }

  /* Extra cover runs are a Pro feature, paid in credits (the welcome cover
     that comes with every book stays free). Paid before the run is
     reserved; given back if the run cannot happen or draws nothing. */
  const billing = await loadBilling(userId);
  if (billing.plan !== "pro") {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }

  /* Marks the run as drawing, so a studio opened or reloaded meanwhile
     waits for these covers instead of offering a second paid run. Taken
     before paying: a request that reads the same run count at the same
     moment (two tabs, a double send) is turned away here, before either
     pays. If the mark cannot be read at all, the run goes ahead regardless. */
  const runsNow = runs + 1;
  const mark = coverDrawKey.run(book.id, runsNow);
  const marked = await claimCoverDraw(mark);
  if (marked === false) {
    return NextResponse.json({ error: "cover_drawing", runs }, { status: 409 });
  }
  try {
    return await payAndDraw({ book, userId, authorRaw, format, runs, runsNow, startedAt });
  } finally {
    if (marked) await releaseCoverDraw(mark);
  }
}

async function payAndDraw({
  book,
  userId,
  authorRaw,
  format,
  runs,
  runsNow,
  startedAt,
}: {
  book: BookRow;
  userId: string;
  authorRaw: string;
  format: NonNullable<ReturnType<typeof getFormat>>;
  runs: number;
  runsNow: number;
  startedAt: number;
}) {
  /* Each request pays under its own key. The run number alone is not
     enough: two requests that read the same count would share one ledger
     entry, the second would pass as a replay without paying, and the
     refund of the one that lost the run would give back the winner's. */
  const creditOp = `cover:${book.id}:${runsNow}:${randomUUID()}`;
  const spent = await spendCredits({
    userId,
    amount: COVER_RUN_CREDITS,
    op: creditOp,
    reason: "cover_run",
    meta: { book: book.id, run: runsNow },
  });
  if (!spent.ok) {
    return NextResponse.json(
      { error: "insufficient_credits", cost: COVER_RUN_CREDITS, balance: spent.balance },
      { status: 402 },
    );
  }

  let reserved: boolean;
  try {
    reserved = await reserveCoverRun(book.id, runs, COVER_RUN_CAP);
  } catch (error) {
    await refundCredits(userId, creditOp, "cover_run_not_started").catch(() => undefined);
    const message = error instanceof Error ? error.message : "";
    if (/cover_runs/i.test(message)) {
      return NextResponse.json({ error: "cover_columns_missing" }, { status: 503 });
    }
    throw error;
  }
  if (!reserved) {
    await refundCredits(userId, creditOp, "cover_run_not_started").catch(() => undefined);
    return NextResponse.json({ error: "cover_cap" }, { status: 429 });
  }

  /* Whatever breaks before a single cover is recorded, the author paid for
     nothing: give the credits back before the error goes out. */
  const fresh: CoverCandidate[] = [];
  try {
    return await drawRun({ book, userId, authorRaw, format, creditOp, runsNow, startedAt, fresh });
  } catch (error) {
    if (fresh.length === 0) {
      await refundCredits(userId, creditOp, "cover_run_failed").catch(() => undefined);
    }
    throw error;
  }
}

async function drawRun({
  book,
  userId,
  authorRaw,
  format,
  creditOp,
  runsNow,
  startedAt,
  fresh,
}: {
  book: BookRow;
  userId: string;
  authorRaw: string;
  format: NonNullable<ReturnType<typeof getFormat>>;
  creditOp: string;
  runsNow: number;
  startedAt: number;
  /** Filled with each cover as it is recorded; the caller refunds when it stays empty. */
  fresh: CoverCandidate[];
}) {
  /* The author name typed here is the one drawn on the cover: remember it.
     Not worth failing a paid run over: the covers carry the name anyway. */
  if (authorRaw !== (book.cover_author ?? "")) {
    try {
      await updateBook(book.id, { cover_author: authorRaw });
    } catch (error) {
      console.error("cover author not saved", error);
    }
  }

  const title = book.title ?? book.outline?.title ?? "Untitled";

  /* One cheap text call turns the idea into a world the image model can
     draw: motifs, palette, mood. If it fails, the covers still get made
     from the idea alone. */
  let brief: Awaited<ReturnType<typeof coverBrief>>;
  try {
    const result = await untilDeadline(
      coverBrief({
        title,
        subtitle: book.subtitle,
        idea: book.idea,
        chapterTitles: (book.outline?.chapters ?? []).map((chapter) => chapter.title),
      }),
      BRIEF_BUDGET_MS,
    );
    if (result === TIMED_OUT) throw new Error("cover brief timed out");
    brief = result;
  } catch (error) {
    console.error("cover brief failed", error);
    brief = fallbackCoverBrief({ idea: book.idea, subtitle: book.subtitle });
  }

  /* Each cover is recorded on the book the moment it is stored, not after
     the slowest of the three: a run cut short still keeps what it drew.
     Past the deadline, nothing more is recorded, so what the answer says
     is exactly what the run delivered (and refunded, when that is nothing). */
  const directions = coverDirections(brief);
  let closed = false;
  const draws = ([0, 1, 2] as const).slice(0, DEV_SINGLE_VARIANT ? 1 : COVERS_PER_RUN).map(async (index) => {
    const prompt = coverPrompt({
      title,
      author: authorRaw,
      idea: book.idea,
      format,
      brief,
      directionIndex: index,
    });
    const variant = `${brief.register}/${directions[index].id}`;
    const picture = await generateCover(prompt, variant, undefined, coverSizeFor(book.format_slug));
    if (closed) return;
    const path = await uploadCoverArt(userId, book.id, picture, COVER_MIME);
    if (closed) return;
    const candidate: CoverCandidate = { path, createdAt: new Date().toISOString(), variant, title };
    await appendCoverCandidates(book.id, [candidate]);
    fresh.push(candidate);
  });

  const results = await untilDeadline(Promise.allSettled(draws), startedAt + DRAW_DEADLINE_MS - Date.now());
  closed = true;
  if (results === TIMED_OUT) {
    console.error("cover run cut off at the time limit", { book: book.id, drawn: fresh.length });
  } else {
    for (const r of results) {
      if (r.status === "rejected") console.error("cover generation failed", r.reason);
    }
  }

  if (fresh.length === 0) {
    await refundCredits(userId, creditOp, "cover_run_failed").catch(() => undefined);
    return NextResponse.json(
      { error: "cover_failed", runs: runsNow, remaining: COVER_RUN_CAP - runsNow },
      { status: 502 },
    );
  }

  // The book as it is now: this run's covers, and any that landed meanwhile.
  const latest = await getBookForUser(book.id, userId);
  const candidates = latest?.cover_candidates ?? fresh;
  const urls = await signCoverArtMany(candidates.map((candidate) => candidate.path));

  return NextResponse.json({
    candidates: candidates.map((candidate, i) => ({ ...candidate, url: urls[i] })),
    // A book that had no cover got the first of the run; the author can still pick another.
    chosen: latest?.cover_url ?? fresh[0].path,
    runs: runsNow,
    remaining: COVER_RUN_CAP - runsNow,
    partial: fresh.length < draws.length,
  });
}
