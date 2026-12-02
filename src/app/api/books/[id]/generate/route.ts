import { auth } from "@clerk/nextjs/server";
import { APIConnectionError, APIError } from "openai";
import { randomUUID } from "crypto";
import {
  RUN_HEARTBEAT_MS,
  chaptersMatchOutline,
  claimBookRun,
  claimChapter,
  endBookRegeneration,
  getBookForUser,
  isRunStale,
  listChapters,
  releaseChapter,
  runCancelled,
  saveOutlineIfMissing,
  saveWrittenChapter,
  stopBookRun,
  syncOutlineChapters,
  touchChapter,
  updateBook,
  updateRunningBook,
} from "@/lib/books";
import { cleanModelText } from "@/lib/generation/clean";
import { openaiConfigured } from "@/lib/generation/openai";
import type { BookOutline } from "@/lib/generation/prompts";
import { generateVerifiedOutline, streamChapter } from "@/lib/generation/run";
import { maxChaptersForFormat } from "@/lib/outline";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

/* Writing a whole book is minutes of streaming, and the platform cuts the
   response at its own ceiling regardless of what the code is doing. Without
   this the stream dies mid-book in production while working fine in dev.
   300 s is what Vercel allows with Fluid compute (its default). Do NOT lower
   it to get a deploy through: a chapter takes about a minute, and below
   about 100 s a chapter no longer fits in one call, so this route refuses
   to start (see MIN_CHAPTER_MS) rather than pay for chapters it would cut. */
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

/* The page's own id for one request (see the client's streamGeneration).
   The run is known by it, so the page's Stop reaches this run and no
   other. Same shape as the creation request id. */
const ATTEMPT_ID = /^[A-Za-z0-9-]{8,80}$/;

async function readAttempt(request: Request): Promise<string | null> {
  const body = (await request.json().catch(() => null)) as { attempt?: unknown } | null;
  const attempt = body && typeof body === "object" ? body.attempt : null;
  return typeof attempt === "string" && ATTEMPT_ID.test(attempt) ? attempt : null;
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

type StopReason = "left" | "stopped" | "deadline";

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
  const attempt = await readAttempt(request);
  const book = await getBookForUser(id, userId);
  if (!book) return jsonError("not_found", 404);

  /* A coloring book's pages are drawn, never written. Its plan can be
     edited page by page, so writing it as chapters would turn any plan into
     a free ebook. */
  if (book.format_slug === "coloring-book") return jsonError("not_an_ebook", 400);

  /* A finished book is edited in the studio. Writing it again would buy a
     whole second book from OpenAI, outside the credits and the hourly limit. */
  if (book.status === "ready") return jsonError("already_written", 409);

  /* The reader pressed Stop while this request was on its way. */
  if (attempt && runCancelled(book, attempt)) return jsonError("stopped", 409);

  /* The book was paid for at its format's price, and that price covers the
     format's own chapter range. An outline past it (a request crafted with
     the cheapest format and a long outline) is never written. */
  const existingOutline = usableOutline(book.outline);
  if (existingOutline && existingOutline.chapters.length > maxChaptersForFormat(book.format_slug)) {
    return jsonError("invalid_outline", 400);
  }

  const running = book.status === "outlining" || book.status === "writing";
  if (running && !isRunStale(book.updated_at)) {
    return jsonError("already_generating", 409);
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
    return jsonError("outline_mismatch", 409);
  }

  if (
    existingChapters.some(
      (chapter) => chapter.status === "writing" && !isRunStale(chapter.updated_at),
    )
  ) {
    return jsonError("already_generating", 409);
  }

  /* Counted only once the request is going to do real work, and only when
     a book STARTS: a continuation or a resume of a book that already holds
     finished chapters is free, otherwise a long book would exhaust the
     hourly allowance on its own slices. Those chapters must still be the
     chapters of this outline: a book whose plan no longer matches its
     chapters is about to be written from scratch, and pays like a start.
     A finished chapter counts even if the author emptied it: it is never
     written again (see syncOutlineChapters). */
  const alreadyWritten =
    chaptersMatchOutline(existingChapters, existingOutline) &&
    existingChapters.some((chapter) => chapter.status === "ready");
  /* A regeneration was counted (and paid) when it was armed. */
  if (!alreadyWritten && !regenOp) {
    const rate = await checkRateLimit(`books:generate:${userId}`, {
      limit: GENERATE_LIMIT,
      windowMs: GENERATE_WINDOW_MS,
    });
    if (!rate.ok) return jsonError("rate_limited", 429);
  }
  const calls = await checkRateLimit(`books:generate-calls:${userId}`, {
    limit: CALL_LIMIT,
    windowMs: GENERATE_WINDOW_MS,
  });
  if (!calls.ok) return jsonError("rate_limited", 429);

  /* Two requests that read the book at the same moment (two tabs, a double
     click) both got this far; only one of them takes it. A Stop that lands
     between the read above and this claim changes run_id, so it wins too. */
  const runId = attempt ?? randomUUID();
  const claimed = await claimBookRun(book.id, {
    stale: running,
    status: existingOutline ? "writing" : "outlining",
    runId,
    seenRunId: book.run_id,
    markRegenStarted: Boolean(regenOp),
  });
  if (!claimed) return jsonError("already_generating", 409);

  const encoder = new TextEncoder();

  /* One signal for everything this run pays for. It fires when the reader
     leaves (when the platform passes the closed connection on), when Stop is
     pressed (DELETE below: the heartbeat finds the book no longer running,
     which does not depend on the platform at all), or at the deadline.
     Chapters already marked ready stay ready, so a resume replays them
     instead of buying them again. */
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
  if (request.signal.aborted) endRun("left");
  request.signal.addEventListener("abort", () => endRun("left"), { once: true });

  /* The heartbeat keeps the book (and the chapter being written) looking
     alive during one long OpenAI call, and is how a Stop pressed anywhere
     reaches this function. */
  const heartbeat = setInterval(() => {
    void (async () => {
      try {
        if (!(await updateRunningBook(book.id, runId))) {
          endRun("stopped");
          return;
        }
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

  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(sseEncode(event, data)));
        } catch {
          // The consumer is gone; the abort path takes it from here.
        }
      };

      let outlinedThisCall = false;
      let writtenThisCall = 0;
      let position = 0;
      let total = 0;

      /* The run ends before the book is finished. What it leaves depends on
         why. The reader left: the book goes back to draft, ready to resume.
         Stop: the book is already draft and is not touched again (another
         run may have it by now). The deadline: back to draft, and the page
         is told to call again, as after any slice. The hand-back names this
         run, so it can never land on a newer run's book; and the book goes
         back before the chapter, since no new run starts while a chapter
         is still held. */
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
        send("error", { code, message: code, regen: true, restored, refunded });
      };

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
          const wasRunning =
            state.reason === "stopped" ? false : await stopBookRun(book.id, { runId });
          if (state.heldChapter) await releaseChapter(state.heldChapter);
          state.heldChapter = null;
          if (state.reason === "stopped" || (state.reason === "deadline" && !wasRunning)) {
            send("stopped", {});
          } else if (state.reason === "deadline") {
            if (writtenThisCall > 0 || outlinedThisCall) {
              send("paused", { nextPosition: position, total });
            } else {
              /* Not one chapter fit in a whole call: calling again would only
                 buy the same unfinished chapter again. */
              send("error", { code: "ai_slow", message: "ai_slow" });
            }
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
          send("status", { status: "writing" });
          send("outline", {
            title: regenOp ? (book.title ?? outline.title) : outline.title,
            subtitle: regenOp ? (book.subtitle ?? outline.subtitle ?? null) : outline.subtitle || null,
            chapters: outline.chapters,
          });
        } else {
          send("status", { status: "outlining" });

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

          send("outline", {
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
            send("chapter_done", {
              id: chapter.id,
              position: chapter.position,
              title: chapter.title,
              body: chapter.body,
            });
            continue;
          }

          /* This call has written its share, or has used enough of its time
             that another chapter might not fit: hand over to the next call
             before the platform cuts us off. The book goes back to draft so
             the follow-up call is not refused as "already generating". */
          const outOfTime = Date.now() - startedAt > NEW_CHAPTER_CUTOFF_MS;
          if (
            writtenThisCall >= CHAPTERS_PER_CALL ||
            (outOfTime && (writtenThisCall > 0 || outlinedThisCall))
          ) {
            paused = true;
            stopBeating();
            if (await stopBookRun(book.id, { runId })) {
              send("paused", { nextPosition: chapter.position, total: chapters.length });
            } else {
              // Stopped between two beats: say so rather than ask for more.
              send("stopped", {});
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
          send("chapter_start", {
            id: chapter.id,
            position: chapter.position,
            title: outlineChapter.title,
          });

          let body = "";
          for await (const chunk of streamChapter({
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
          })) {
            body += chunk;
            send("chapter_delta", {
              id: chapter.id,
              position: chapter.position,
              delta: chunk,
            });
          }

          /* An abort closes the OpenAI stream quietly, so the loop above can
             end with half a chapter. That text is not finished work: the
             hand-back below puts the chapter back to pending so a resume
             writes it again in full. */
          if (run.signal.aborted) break;

          /* Model output only: the typographic tells of machine writing are
             removed before the text is saved. The studio shows the cleaned
             body through chapter_done, replacing what it streamed. */
          body = cleanModelText(body);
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
          send("chapter_done", {
            id: chapter.id,
            position: chapter.position,
            title: outlineChapter.title,
            body,
          });
        }

        if (paused) return;
        if (superseded) {
          stopBeating();
          send("error", { code: "already_generating", message: "already_generating" });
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
            send("done", { status: "ready", bookId: book.id, regenerated: true });
          } else {
            /* Not this run's any more (stopped, taken over): the book stays
               paused, and the next Resume replays every chapter and ends it. */
            await stopBookRun(book.id, { runId }).catch(() => {});
            send("stopped", {});
          }
          return;
        }
        await updateBook(book.id, { status: "ready", error: null });
        send("done", { status: "ready", bookId: book.id });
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
          // Book first, then the chapter, for the same reason as handBack.
          await stopBookRun(book.id, { runId, failure: code });
          if (state.heldChapter) await releaseChapter(state.heldChapter);
          state.heldChapter = null;
        } catch {
          // ignore secondary failure
        }
        send("error", { code, message: code });
      } finally {
        stopBeating();
        closed = true;
        try {
          controller.close();
        } catch {
          // Already closed by the cancel.
        }
      }
    },
    cancel() {
      endRun("left");
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

/**
 * DELETE { attempt? } → { stopped }
 *
 * Stop, as the Stop button means it: the book goes back to draft at once,
 * whatever the platform does with the page's closed connection. The run
 * that was writing notices on its next heartbeat, puts the chapter it was
 * writing back to pending and ends without buying another one. The
 * finished chapters stay, and "Resume writing" picks up from them.
 *
 * `attempt` is the page's own request (Stop, or the page being left): only
 * that run is stopped, and if it has not started yet it never will. Without
 * it ("Continue here"), whatever run has the book is stopped.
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
      : await stopBookRun(book.id, { cancel: attempt ?? undefined });
  return new Response(JSON.stringify({ stopped }), {
    headers: { "Content-Type": "application/json" },
  });
}
