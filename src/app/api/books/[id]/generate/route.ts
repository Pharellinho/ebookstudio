import { auth } from "@clerk/nextjs/server";
import { after } from "next/server";
import { APIConnectionError, APIError } from "openai";
import { randomUUID } from "crypto";
import {
  RUN_HEARTBEAT_MS,
  chaptersMatchOutline,
  claimBookRun,
  claimChapter,
  endBookRegeneration,
  getBookForUser,
  handoffMark,
  isHandoffMark,
  isRunStale,
  isStopMark,
  listChapters,
  releaseChapter,
  runCancelled,
  saveOutlineIfMissing,
  saveWrittenChapter,
  stopBookByAuthor,
  stopBookRun,
  syncOutlineChapters,
  touchChapter,
  updateBook,
  updateRunningBook,
  writingWanted,
  type BookRow,
} from "@/lib/books";
import {
  CONTINUE_HEADER,
  issueContinueToken,
  readContinueToken,
  type ContinueClaims,
} from "@/lib/generation/continue-token";
import { openaiConfigured } from "@/lib/generation/openai";
import type { BookOutline } from "@/lib/generation/prompts";
import { generateVerifiedOutline, writeCheckedChapter } from "@/lib/generation/run";
import { maxChaptersForFormat } from "@/lib/outline";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";
import { site } from "@/lib/site";

type Params = { params: Promise<{ id: string }> };

/* Writing a whole book is minutes of streaming, and the platform cuts the
   response at its own ceiling regardless of what the code is doing. Without
   this the stream dies mid-book in production while working fine in dev.
   300 s is what Vercel allows with Fluid compute (its default). Do NOT lower
   it to get a deploy through: a chapter takes about a minute, and below
   about 100 s a chapter no longer fits in one call, so this route refuses
   to start (see MIN_CHAPTER_MS) rather than pay for chapters it would cut.
   It covers the server's own continuation (PUT) too. */
export const maxDuration = 300;

const GENERATE_LIMIT = 6;
const GENERATE_WINDOW_MS = 60 * 60 * 1000;
/* Every call, continuations included: a 30-chapter novel needs about ten
   slices, so 40 an hour never slows a real author, but a Stop/Resume loop
   (each one re-buying the chapter it interrupted) has a hard ceiling. */
const CALL_LIMIT = 90;

/* A capable model takes close to a minute per chapter, and the platform
   cuts a function at maxDuration. So one call writes at most this many NEW
   chapters, then ends with a "paused" event; the client calls again at
   once and the route resumes from the chapters already marked ready. */
const CHAPTERS_PER_CALL = 3;

/* Anything still streaming at this point is stopped by the route itself,
   cleanly, a little before the platform would do it: a function the
   platform cuts runs none of the code below, the chapter in progress was
   paid for and is lost, and the book stays "writing". */
const RUN_DEADLINE_MS = maxDuration * 1000 - Math.min(20_000, maxDuration * 100);
/* Time, not only the count, decides when a call hands over: three slow
   chapters can pass maxDuration. So no new chapter starts once this much of
   the call has gone by, which leaves a slow chapter its two minutes. The
   first chapter of a call always starts. */
const SLOW_CHAPTER_MS = 130_000;
const NEW_CHAPTER_CUTOFF_MS = Math.max(0, RUN_DEADLINE_MS - SLOW_CHAPTER_MS);
/* Below this, most chapters would be cut at the deadline: each one paid
   for, none saved, and the book could never be finished. */
const MIN_CHAPTER_MS = 90_000;

/* When nobody watches, a slice that ends with work left calls this route
   again (PUT, below) to write the next one. A page that watches claims the
   next slice itself within about a second of "paused", and keeps its live
   text; the server's continuation waits this long first, then steps aside
   if the page took the book. */
const CONTINUE_GRACE_MS = 15_000;
/* How long a slice waits for its continuation to answer "accepted". The
   slice stopped itself at the deadline (280 s at most), so this still ends
   inside maxDuration. A cold `next dev` compiles the route first. */
const CONTINUE_ACK_TIMEOUT_MS = process.env.NODE_ENV === "development" ? 30_000 : 8_000;
/* A run whose heartbeat has not reached the database for this long ends
   itself, before it would look dead to everyone else (RUN_STALE_AFTER_MS,
   60 s): a run cut off from the database must never come back and write
   over a newer run that took the book meanwhile. */
const HEARTBEAT_LOST_MS = 35_000;

/* The page's own id for one request (see the client's streamGeneration).
   The run is known by it, so the page's Stop reaches this run and no
   other. Same shape as the creation request id. */
const ATTEMPT_ID = /^[A-Za-z0-9-]{8,80}$/;

/* What the page sent: its request id, and `auto` when nobody clicked (the
   page or the dashboard picking a book up on its own, the next slice at a
   boundary). An automatic call never writes over the author's Stop: see
   prepareSlice. Anything but a literal true is a click. */
async function readClaim(request: Request): Promise<{ attempt: string | null; auto: boolean }> {
  type Body = { attempt?: unknown; auto?: unknown };
  const body = (await request.json().catch(() => null)) as Body | null;
  const fields: Body = body && typeof body === "object" ? body : {};
  const attempt = fields.attempt;
  return {
    attempt: typeof attempt === "string" && ATTEMPT_ID.test(attempt) ? attempt : null,
    auto: fields.auto === true,
  };
}

async function readAttempt(request: Request): Promise<string | null> {
  return (await readClaim(request)).attempt;
}

function sseEncode(event: string, data: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function jsonError(error: string, status: number) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function usableOutline(outline: BookOutline | null): BookOutline | null {
  return outline &&
    Array.isArray(outline.chapters) &&
    outline.chapters.length > 0 &&
    outline.title
    ? outline
    : null;
}

/* What the reader is told when a run fails. The provider's own words ("You
   exceeded your current quota, please check your plan and billing details")
   read as if the reader's EbookStudio plan were the problem, so they stay in
   the server log and the page gets a code it turns into a sentence. */
function failureCode(error: unknown): string {
  if (error instanceof APIConnectionError) return "ai_unavailable";
  if (error instanceof APIError) {
    const status = error.status ?? 0;
    if (status === 429 || status >= 500) return "ai_unavailable";
  }
  return "generation_failed";
}

type StopReason = "stopped" | "deadline";

/* One slice of writing: from the claim of the book to its hand-over, the
   end of the book, a Stop or the deadline. Started by the page (POST), or
   by the previous slice when nobody watches (PUT). */
type SliceInput = {
  bookId: string;
  userId: string;
  /** The page's own request id; null for the server's continuation. */
  attempt: string | null;
  /** When the call started: the deadline counts from here. */
  startedAt: number;
  /** This deployment's origin, as the request reached it. */
  origin: string;
  /** 0 for the page; n for the nth server continuation in a row. */
  hop: number;
  /** The server's continuation: the hand-over mark it was sent for. */
  expectRunId?: string;
  /** The page asked on its own, not on a click: only a book that should go on is taken. */
  auto?: boolean;
};

type Slice = {
  input: SliceInput;
  book: BookRow;
  runId: string;
  regenOp: string | null;
  existingOutline: BookOutline | null;
};

/* Where a slice's events go: the page's stream, or nowhere when nobody
   watches. Sending never throws, and the writing never waits on it. */
type SliceIO = { send(event: string, data: unknown): void; close(): void };

/* Every check that decides whether this slice may write, then the claim of
   the book. Nothing is paid for until it returns ok. */
async function prepareSlice(
  input: SliceInput,
): Promise<{ ok: false; error: string; status: number } | { ok: true; slice: Slice }> {
  const { userId, attempt } = input;
  const book = await getBookForUser(input.bookId, userId);
  if (!book) return { ok: false, error: "not_found", status: 404 };

  /* The server's continuation is sent for one hand-over only. The page (or
     another tab) that claimed the book first has it, and a Stop replaced
     the mark: either way it steps aside, before any rate limit is counted. */
  if (
    input.expectRunId !== undefined &&
    (book.status !== "draft" || book.run_id !== input.expectRunId)
  ) {
    return { ok: false, error: "superseded", status: 409 };
  }

  /* A coloring book's pages are drawn, never written. Its plan can be
     edited page by page, so writing it as chapters would turn any plan into
     a free ebook. */
  if (book.format_slug === "coloring-book") return { ok: false, error: "not_an_ebook", status: 400 };

  /* A finished book is edited in the studio. Writing it again would buy a
     whole second book from OpenAI, outside the credits and the hourly limit. */
  if (book.status === "ready") return { ok: false, error: "already_written", status: 409 };

  /* The reader pressed Stop while this request was on its way. */
  if (attempt && runCancelled(book, attempt)) return { ok: false, error: "stopped", status: 409 };

  /* The book was paid for at its format's price, and that price covers the
     format's own chapter range. An outline past it (a request crafted with
     the cheapest format and a long outline) is never written. */
  const existingOutline = usableOutline(book.outline);
  if (existingOutline && existingOutline.chapters.length > maxChaptersForFormat(book.format_slug)) {
    return { ok: false, error: "invalid_outline", status: 400 };
  }

  const running = book.status === "outlining" || book.status === "writing";
  if (running && !isRunStale(book.updated_at)) {
    return { ok: false, error: "already_generating", status: 409 };
  }

  /* A run that was just stopped may still be finishing the chapter it holds
     (it notices the stop on its next heartbeat and lets go of it). Starting
     now would buy that chapter twice; the page asks again a moment later. */
  const existingChapters = await listChapters(book.id);

  /* A whole-book regeneration (armed by POST /regenerate, already paid):
     the same outline, every chapter written again. Its chapters must still
     line up with the outline, or syncOutlineChapters would delete them
     (and their earlier text) instead of rewriting them. */
  const regenOp = book.regen_op ?? null;
  if (regenOp && !chaptersMatchOutline(existingChapters, existingOutline)) {
    return { ok: false, error: "outline_mismatch", status: 409 };
  }

  if (
    existingChapters.some(
      (chapter) => chapter.status === "writing" && !isRunStale(chapter.updated_at),
    )
  ) {
    return { ok: false, error: "already_generating", status: 409 };
  }

  /* An automatic call (a page or a book list picking the book up on its
     own, the next slice at a boundary) decides from what it saw, and that
     can be old: the browser's Back button restores a page as it was, with
     no new request. So the server asks again, from this fresh read: the
     author's Stop always wins, and otherwise only a book that should go on
     (writingWanted) is taken. Only a click (Resume, Try again) writes over
     a Stop. A regeneration follows the same rule: an automatic claim may
     only carry on one that is already under way (a hand-over, or a run
     that died in the last day). One that failed, or was armed and never
     started, waits for the author, who may still choose a restore and a
     refund instead. Refused before the rate limits, so it costs nothing;
     and the claim below compares and sets on this same read, so a Stop
     that lands after it still wins. Before migration 0017 (run_id
     undefined) there is no mark to judge by: the book goes by its status
     alone, as before. */
  if (
    input.auto &&
    book.run_id !== undefined &&
    (isStopMark(book.run_id) || !writingWanted(book, existingChapters))
  ) {
    return { ok: false, error: "stopped", status: 409 };
  }

  /* Counted only once the request is going to do real work, and only when
     a book STARTS: a continuation or a resume of a book that already holds
     finished chapters is free, otherwise a long book would exhaust the
     hourly allowance on its own slices. Those chapters must still be the
     chapters of this outline: a book whose plan no longer matches its
     chapters is about to be written from scratch, and pays like a start.
     A finished chapter counts even if the author emptied it: it is never
     written again (see syncOutlineChapters). A hand-over is never a start
     either: the slice before it wrote the outline or a chapter. */
  const alreadyWritten =
    chaptersMatchOutline(existingChapters, existingOutline) &&
    existingChapters.some((chapter) => chapter.status === "ready");
  /* A regeneration was counted (and paid) when it was armed. */
  if (!alreadyWritten && !regenOp && !isHandoffMark(book.run_id)) {
    const rate = await checkRateLimit(`books:generate:${userId}`, {
      limit: GENERATE_LIMIT,
      windowMs: GENERATE_WINDOW_MS,
    });
    if (!rate.ok) return { ok: false, error: "rate_limited", status: 429 };
  }
  const calls = await checkRateLimit(`books:generate-calls:${userId}`, {
    limit: CALL_LIMIT,
    windowMs: GENERATE_WINDOW_MS,
  });
  if (!calls.ok) return { ok: false, error: "rate_limited", status: 429 };

  /* Two requests that read the book at the same moment (two tabs, a double
     click, the page and the server's continuation) both got this far; only
     one of them takes it. A Stop that lands between the read above and this
     claim changes run_id, so it wins too. */
  const runId = attempt ?? randomUUID();
  const claimed = await claimBookRun(book.id, {
    stale: running,
    status: existingOutline ? "writing" : "outlining",
    runId,
    seenRunId: book.run_id,
    markRegenStarted: Boolean(regenOp),
  });
  if (!claimed) return { ok: false, error: "already_generating", status: 409 };

  return { ok: true, slice: { input, book, runId, regenOp, existingOutline } };
}

/* Writes one slice of a claimed book. It never depends on anyone reading
   its events: the page may have left, or there was never a page. */
async function runSlice(slice: Slice, io: SliceIO): Promise<void> {
  const { book, runId, regenOp, existingOutline } = slice;
  const { startedAt } = slice.input;

  /* One signal for everything this run pays for. It fires when Stop is
     pressed (DELETE below: the heartbeat finds the book no longer this
     run's, which does not depend on the platform at all), when the database
     stops answering, or at the deadline. The reader leaving is not one of
     them: the writing goes on without the page. Chapters already marked
     ready stay ready, so a resume replays them instead of buying them again. */
  const run = new AbortController();
  const state: { reason: StopReason | null; heldChapter: string | null } = {
    reason: null,
    heldChapter: null,
  };
  const endRun = (reason: StopReason) => {
    if (run.signal.aborted) return;
    state.reason = reason;
    run.abort();
  };

  /* The heartbeat keeps the book (and the chapter being written) looking
     alive during one long OpenAI call, and is how a Stop pressed anywhere
     reaches this function. Its ping tells a watching page the stream is
     still alive while a slow chapter has not produced a word yet. A run
     whose beats stop reaching the database (failing, or hanging) ends
     itself, before it would look dead to everyone else. */
  let lastBeatOkAt = Date.now();
  const heartbeat = setInterval(() => {
    io.send("ping", {});
    if (Date.now() - lastBeatOkAt > HEARTBEAT_LOST_MS) {
      console.error(`[scribe] book ${book.id}: database unreachable, ending run`);
      endRun("stopped");
      return;
    }
    void (async () => {
      try {
        if (!(await updateRunningBook(book.id, runId))) {
          endRun("stopped");
          return;
        }
        lastBeatOkAt = Date.now();
        if (state.heldChapter) await touchChapter(state.heldChapter);
      } catch (error) {
        console.error("generate heartbeat failed", error);
      }
    })();
  }, RUN_HEARTBEAT_MS);
  const deadline = setTimeout(
    () => endRun("deadline"),
    Math.max(0, RUN_DEADLINE_MS - (Date.now() - startedAt)),
  );
  const stopBeating = () => {
    clearInterval(heartbeat);
    clearTimeout(deadline);
  };

  /* The hand-over mark this slice left on the book, when the rest of the
     book is to be written by the next slice. */
  let chainTo: string | null = null;

  let outlinedThisCall = false;
  let writtenThisCall = 0;
  let position = 0;
  let total = 0;

  /* A regeneration that fails is put back exactly as it was and refunded,
     in one database step (end_book_regeneration "rollback"). The chapter
     this run held is let go first, while the run still holds the book.
     If that step cannot run, the book is marked failed, still paid: the
     studio then offers "Try again" (free) or "Restore my book and
     refund". */
  const failRegeneration = async (code: string) => {
    stopBeating();
    if (state.heldChapter) await releaseChapter(state.heldChapter).catch(() => {});
    state.heldChapter = null;
    let restored = false;
    let refunded = 0;
    try {
      const result = await endBookRegeneration(book.id, book.user_id, regenOp as string, "rollback", runId);
      restored = result.newChapters >= 0;
      refunded = result.refunded;
    } catch (error) {
      console.error("regeneration rollback failed", error);
    }
    if (!restored) await stopBookRun(book.id, { runId, failure: code }).catch(() => {});
    io.send("error", { code, message: code, regen: true, restored, refunded });
  };

  /* The run ends before the book is finished. What it leaves depends on
     why. Stop: the book already carries the author's mark and is not
     touched again (another run may have it by now). The deadline, after
     some progress: the book is handed over to the next slice, exactly as
     between two slices. The deadline with nothing done: the book is marked
     failed ("ai_slow"), so an author who comes back sees why. The
     hand-over names this run, so it can never land on a newer run's book;
     and the chapter is let go first, while this run still holds the book,
     so the next slice never finds it still "writing". */
  const handBack = async () => {
    stopBeating();
    /* Not one chapter fit in a whole call (see below): for a regeneration
       that is a failure, rolled back and refunded, decided before the
       book is handed back so the rollback still finds this run on it. */
    if (
      regenOp &&
      state.reason === "deadline" &&
      writtenThisCall === 0 &&
      !outlinedThisCall
    ) {
      await failRegeneration("ai_slow");
      return;
    }
    try {
      if (state.heldChapter) await releaseChapter(state.heldChapter);
      state.heldChapter = null;
      if (state.reason === "stopped") {
        io.send("stopped", {});
        return;
      }
      if (writtenThisCall > 0 || outlinedThisCall) {
        const mark = handoffMark();
        if (await stopBookRun(book.id, { runId, next: mark })) {
          chainTo = mark;
          io.send("paused", { nextPosition: position, total });
        } else {
          io.send("stopped", {});
        }
      } else {
        /* Not one chapter fit in a whole call: calling again would only
           buy the same unfinished chapter again. */
        const wasRunning = await stopBookRun(book.id, { runId, failure: "ai_slow" });
        if (wasRunning) io.send("error", { code: "ai_slow", message: "ai_slow" });
        else io.send("stopped", {});
      }
    } catch (error) {
      console.error("could not hand the book back", error);
    }
  };

  try {
    let outline = existingOutline;

    if (outline) {
      /* A regeneration keeps the book's own title and subtitle (the
         author may have renamed it in the studio): only a first writing
         takes them from the outline. */
      if (
        !(await updateRunningBook(
          book.id,
          runId,
          regenOp ? {} : { title: outline.title, subtitle: outline.subtitle || null },
        ))
      ) {
        endRun("stopped");
      }
      io.send("status", { status: "writing" });
      io.send("outline", {
        title: regenOp ? (book.title ?? outline.title) : outline.title,
        subtitle: regenOp ? (book.subtitle ?? outline.subtitle ?? null) : outline.subtitle || null,
        chapters: outline.chapters,
      });
    } else {
      io.send("status", { status: "outlining" });

      /* Audited before a single chapter is bought: elements from the
         wrong country, region or field are sent back once. */
      const verified = await generateVerifiedOutline({
        idea: book.idea,
        formatSlug: book.format_slug,
      });
      outline = verified.outline;
      outlinedThisCall = true;
      if (verified.problems.length > 0) {
        console.warn(
          `outline audit for book ${book.id}: ${verified.problems.length} problem(s), regenerated=${verified.regenerated}`,
          verified.problems,
        );
      }

      const saved = {
        title: outline.title,
        subtitle: outline.subtitle || null,
        outline,
      };
      /* The outline is kept even when the run was stopped meanwhile: it
         is paid for, and the next run starts from it. */
      if (run.signal.aborted) {
        await saveOutlineIfMissing(book.id, saved);
      } else if (!(await updateRunningBook(book.id, runId, { ...saved, status: "writing" }))) {
        await saveOutlineIfMissing(book.id, saved);
        endRun("stopped");
      }

      io.send("outline", {
        title: outline.title,
        subtitle: outline.subtitle || null,
        chapters: outline.chapters,
      });
    }

    const chapters = run.signal.aborted ? [] : await syncOutlineChapters(book.id, outline);
    total = chapters.length;

    const previousTitles: string[] = [];
    let paused = false;
    let superseded = false;

    for (let index = 0; index < chapters.length; index++) {
      // Checked before every chapter so a stop never buys one more.
      if (run.signal.aborted) break;

      const chapter = chapters[index];
      const outlineChapter = outline.chapters[index];
      position = chapter.position;

      /* Written on an earlier attempt. Replay it so the reader sees the
         whole book, without buying the same chapter twice. A chapter the
         author emptied in the studio is replayed empty, not bought again. */
      if (chapter.status === "ready") {
        previousTitles.push(chapter.title);
        io.send("chapter_done", {
          id: chapter.id,
          position: chapter.position,
          title: chapter.title,
          body: chapter.body,
        });
        continue;
      }

      /* This call has written its share, or has used enough of its time
         that another chapter might not fit: hand over to the next slice
         before the platform cuts us off. The book goes back to draft with
         a hand-over mark, so the next slice (the page, or the server's own
         continuation when nobody watches) is not refused as "already
         generating", and only one of them takes it. */
      const outOfTime = Date.now() - startedAt > NEW_CHAPTER_CUTOFF_MS;
      if (
        writtenThisCall >= CHAPTERS_PER_CALL ||
        (outOfTime && (writtenThisCall > 0 || outlinedThisCall))
      ) {
        paused = true;
        stopBeating();
        const mark = handoffMark();
        try {
          if (await stopBookRun(book.id, { runId, next: mark })) {
            chainTo = mark;
            io.send("paused", { nextPosition: chapter.position, total: chapters.length });
          } else {
            // Stopped between two beats: say so rather than ask for more.
            io.send("stopped", {});
          }
        } catch (error) {
          /* The book is still this run's (it goes stale within a minute,
             then continues on the next visit) or already handed over:
             either way the page may ask for the next slice. */
          console.error(`[scribe] book ${book.id}: hand-over failed`, error);
          io.send("paused", { nextPosition: chapter.position, total: chapters.length });
        }
        break;
      }

      /* Another run took this chapter: it has the book now. The book and
         its chapters are left to it. */
      if (!(await claimChapter(chapter.id))) {
        superseded = true;
        break;
      }
      state.heldChapter = chapter.id;
      io.send("chapter_start", {
        id: chapter.id,
        position: chapter.position,
        title: outlineChapter.title,
      });

      /* Written, then checked for fields to fill in and words to the
         author: such a draft is written once more (the page starts the
         chapter over), and one that still fails is saved and marked in
         the studio. */
      const written = await writeCheckedChapter(
        {
          idea: book.idea,
          formatSlug: book.format_slug,
          /* The fixed outline title, never the editable book title: a
             rename between calls must not steer a paid regeneration. */
          bookTitle: outline.title,
          chapterTitle: outlineChapter.title,
          chapterSummary: outlineChapter.summary,
          chapterIndex: index,
          chapterTotal: chapters.length,
          previousTitles,
          signal: run.signal,
        },
        {
          subject: `${book.idea}\n${outline.title}`,
          onDelta: (chunk) =>
            io.send("chapter_delta", {
              id: chapter.id,
              position: chapter.position,
              delta: chunk,
            }),
          onRetry: () =>
            io.send("chapter_start", {
              id: chapter.id,
              position: chapter.position,
              title: outlineChapter.title,
            }),
        },
      );
      const body = written.body;

      /* An abort closes the OpenAI stream quietly, so the loop above can
         end with half a chapter. That text is not finished work: the
         hand-back below puts the chapter back to pending so a resume
         writes it again in full. */
      if (run.signal.aborted) break;

      /* Model output only: the typographic tells of machine writing were
         removed (writeCheckedChapter) before the text is saved. The studio
         shows the cleaned body through chapter_done, replacing what it
         streamed. */
      // An empty answer is not a chapter; it must never be saved as one.
      if (!body.trim()) throw new Error("empty chapter from the model");
      /* Saved only while this run still holds the chapter: a Stop or a
         cancelled regeneration may have let it go (or put its earlier
         text back) in the meantime, and must not be overwritten. */
      const saved = await saveWrittenChapter(chapter.id, {
        title: outlineChapter.title,
        body,
        status: "ready",
      });
      state.heldChapter = null;
      if (!saved) {
        endRun("stopped");
        break;
      }
      previousTitles.push(outlineChapter.title);
      writtenThisCall += 1;
      // Keeps the staleness check honest, and notices a Stop between beats.
      if (!(await updateRunningBook(book.id, runId))) endRun("stopped");
      io.send("chapter_done", {
        id: chapter.id,
        position: chapter.position,
        title: outlineChapter.title,
        body,
      });
    }

    if (paused) return;
    if (superseded) {
      stopBeating();
      io.send("error", { code: "already_generating", message: "already_generating" });
      return;
    }
    if (run.signal.aborted) {
      await handBack();
      return;
    }

    stopBeating();
    if (regenOp) {
      /* Every chapter has its new text: the earlier text becomes each
         chapter's previous version, and the book is ready again. */
      const result = await endBookRegeneration(book.id, book.user_id, regenOp, "done", runId);
      if (result.newChapters >= 0) {
        io.send("done", { status: "ready", bookId: book.id, regenerated: true });
      } else {
        /* Not this run's any more (stopped, taken over): the book stays
           paused, and the next Resume replays every chapter and ends it. */
        await stopBookRun(book.id, { runId }).catch(() => {});
        io.send("stopped", {});
      }
      return;
    }
    await updateBook(book.id, { status: "ready", error: null });
    io.send("done", { status: "ready", bookId: book.id });
  } catch (error) {
    // A stop mid-chapter surfaces as an abort error from the OpenAI
    // stream: that is a stop, not a failure.
    if (run.signal.aborted) {
      await handBack();
      return;
    }
    console.error("generate failed", error);
    const code = failureCode(error);
    stopBeating();
    if (regenOp) {
      await failRegeneration(code);
      return;
    }
    try {
      // Book first, then the chapter: while the chapter is held, no new run starts on it.
      await stopBookRun(book.id, { runId, failure: code });
      if (state.heldChapter) await releaseChapter(state.heldChapter);
      state.heldChapter = null;
    } catch {
      // ignore secondary failure
    }
    io.send("error", { code, message: code });
  } finally {
    stopBeating();
    io.close();
    /* Here, not after the try: the returns inside it would skip it. The
       page has had its "paused" (and its stream has ended) by now; the
       continuation waits before claiming, so a watching page goes first. */
    if (chainTo) await requestContinuation(slice, chainTo);
  }
}

/* Where the next slice is requested. Production calls its canonical
   address, never one read from a Host header. A Preview deployment sits
   behind Vercel's login and writes to the PRODUCTION database: it never
   chains, and a book there continues only when it is opened. Locally
   (`next dev`, `next start`) the request's own origin. */
function continuationOrigin(requestOrigin: string): string | null {
  if (process.env.VERCEL !== "1") return requestOrigin;
  if (process.env.VERCEL_ENV === "production") return site.url;
  return null;
}

/* Asks this route (PUT) to write the next slice of a book this slice has
   just handed over, for when nobody is watching. Never throws: if the
   request is lost, the book waits with its hand-over mark, and opening it
   (or the dashboard) continues it. */
async function requestContinuation(slice: Slice, mark: string): Promise<void> {
  const { book } = slice;
  const hop = slice.input.hop + 1;
  /* A chain never needs more hops than the book has chapters (each hop
     follows a slice that wrote something); past that, something loops. */
  if (hop > maxChaptersForFormat(book.format_slug) + 2) {
    console.warn(`[scribe] book ${book.id} hop cap reached; continues on next visit`);
    return;
  }
  const base = continuationOrigin(slice.input.origin);
  if (!base) {
    console.info(
      `[scribe] book ${book.id}: no server continuation on this deployment (VERCEL_ENV=${process.env.VERCEL_ENV ?? "unset"}); continues on next visit`,
    );
    return;
  }
  let token: string;
  try {
    token = issueContinueToken({ bookId: book.id, userId: slice.input.userId, handoff: mark, hop });
  } catch (error) {
    console.error(
      `[scribe] book ${book.id}: continuation not signed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return;
  }
  try {
    const response = await fetch(`${base}/api/books/${book.id}/generate`, {
      method: "PUT",
      headers: { [CONTINUE_HEADER]: token },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(CONTINUE_ACK_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    if (response.status === 202) {
      console.info(`[scribe] book ${book.id} handed over (hop ${hop}): continuation accepted`);
    } else {
      console.warn(`[scribe] book ${book.id} handed over (hop ${hop}): continuation refused ${response.status}`);
    }
  } catch (error) {
    console.warn(
      `[scribe] book ${book.id} handed over (hop ${hop}): continuation unreachable ${error instanceof Error ? error.name : "error"}`,
    );
  }
}

export async function POST(request: Request, { params }: Params) {
  const startedAt = Date.now();
  if (!originAllowed(request)) return jsonError("forbidden", 403);

  const { userId } = await auth();
  if (!userId) return jsonError("unauthorized", 401);

  if (!openaiConfigured()) return jsonError("openai_not_configured", 503);

  if (RUN_DEADLINE_MS < MIN_CHAPTER_MS) {
    console.error(
      `generate: maxDuration is ${maxDuration}s, too short to write a chapter. Set it back to 300.`,
    );
    return jsonError("call_too_short", 503);
  }

  const { id } = await params;
  const { attempt, auto } = await readClaim(request);
  const prepared = await prepareSlice({
    bookId: id,
    userId,
    attempt,
    startedAt,
    origin: new URL(request.url).origin,
    hop: 0,
    auto,
  });
  if (!prepared.ok) return jsonError(prepared.error, prepared.status);

  /* The page's live view of the slice. The writing itself runs in after(),
     so it goes on when the reader leaves (another page of the app, a closed
     tab, a locked phone): nothing the reader's connection does stops it,
     only Stop, the deadline or the end of the book. */
  const encoder = new TextEncoder();
  let tap: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      tap = controller;
    },
    cancel() {
      // The reader is gone: the writing goes on.
      tap = null;
    },
  });
  const io: SliceIO = {
    send(event, data) {
      if (!tap) return;
      try {
        tap.enqueue(encoder.encode(sseEncode(event, data)));
      } catch {
        tap = null;
      }
    },
    close() {
      const current = tap;
      tap = null;
      try {
        current?.close();
      } catch {
        // Already closed by the reader.
      }
    },
  };
  after(
    runSlice(prepared.slice, io)
      .catch((error) => console.error("[scribe] slice crashed", error))
      .finally(() => io.close()),
  );

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

/**
 * PUT (header x-scribe-continue) → 202 { accepted }
 *
 * The next slice of a book, asked for by the slice before it when nobody
 * is watching. Server to server: no Clerk session (the middleware lets this
 * one method through) and no browser origin. The signed token names the
 * book, its owner and the exact hand-over mark, and is good for two
 * minutes; anything else is "not found". The answer comes at once; the
 * slice starts after a grace period, so a page that is watching claims the
 * book first and keeps its live text, and this one steps aside.
 */
export async function PUT(request: Request, { params }: Params) {
  const startedAt = Date.now();
  const { id } = await params;
  let claims: ContinueClaims | null = null;
  try {
    claims = readContinueToken(request.headers.get(CONTINUE_HEADER) ?? "", id);
  } catch (error) {
    console.error("[scribe] continuation token unreadable", error instanceof Error ? error.message : error);
  }
  if (!claims) return jsonError("not_found", 404);
  if (!openaiConfigured() || RUN_DEADLINE_MS < MIN_CHAPTER_MS) {
    return jsonError("openai_not_configured", 503);
  }
  after(continueAfterGrace(claims, startedAt, new URL(request.url).origin));
  return new Response(JSON.stringify({ accepted: true }), {
    status: 202,
    headers: { "Content-Type": "application/json" },
  });
}

/* The deadline and the new-chapter cutoff count from the PUT's arrival,
   grace included, so the slice still ends inside maxDuration. */
async function continueAfterGrace(claims: ContinueClaims, startedAt: number, origin: string) {
  try {
    // A page that is watching claims first: it POSTs within about a second of "paused".
    await new Promise((resolve) => setTimeout(resolve, CONTINUE_GRACE_MS));
    const prepared = await prepareSlice({
      bookId: claims.bookId,
      userId: claims.userId,
      attempt: null,
      startedAt,
      origin,
      hop: claims.hop,
      expectRunId: claims.handoff,
    });
    if (!prepared.ok) {
      // "superseded": the page took it, or the author stopped it.
      console.info(`[scribe] continuation for book ${claims.bookId}: ${prepared.error}`);
      return;
    }
    console.info(`[scribe] continuation claimed book ${claims.bookId} (hop ${claims.hop})`);
    await runSlice(prepared.slice, {
      send() {},
      close() {},
    });
  } catch (error) {
    console.error("[scribe] continuation failed", error);
  }
}

/**
 * DELETE { attempt? } → { stopped }
 *
 * Stop, as the Stop button means it, for the whole book, whoever writes it:
 * this page, another tab, or the server's continuation while nobody
 * watched. The book goes back to draft at once with a lasting mark, which
 * also kills a hand-over waiting for its next slice, so nothing continues
 * it until the author presses Resume. The run that was writing notices on
 * its next heartbeat, puts the chapter it was writing back to pending and
 * ends without buying another one. The finished chapters stay, and
 * "Resume writing" picks up from them.
 *
 * `attempt` is the page's own request: if it is still on its way, it is
 * refused when it arrives.
 */
export async function DELETE(request: Request, { params }: Params) {
  if (!originAllowed(request)) return jsonError("forbidden", 403);

  const { userId } = await auth();
  if (!userId) return jsonError("unauthorized", 401);

  const { id } = await params;
  const attempt = await readAttempt(request);
  const book = await getBookForUser(id, userId);
  if (!book) return jsonError("not_found", 404);

  // A coloring book is "writing" while its pages are drawn; that is not a run to stop.
  const stopped =
    book.format_slug === "coloring-book"
      ? false
      : await stopBookByAuthor(book.id, attempt ?? undefined);
  return new Response(JSON.stringify({ stopped }), {
    headers: { "Content-Type": "application/json" },
  });
}
