import { NextResponse, after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  deleteBookForUser,
  getBookForUser,
  isRunStale,
  listChapterBodies,
  listChapterHeads,
  listChapters,
  rewriteLocked,
  runIsLive,
  settleExpiredRewrites,
  updateBook,
  writingWanted,
} from "@/lib/books";
import { resolveTheme, themesForFormat } from "@/lib/book-design";
import { COVER_AUTHOR_MAX } from "@/lib/cover-rules";
import { originAllowed } from "@/lib/request-origin";
import { parseOutline } from "@/lib/outline";
import { parseColoringSettings } from "@/lib/coloring";
import { listPages } from "@/lib/coloring-pages";
import { markPaidBookDeleted, refundCredits, sealFreeBook } from "@/lib/billing/credits";
import { removeBookExports } from "@/lib/export/delivery";
import { removeBookFiles } from "@/lib/covers";

type Params = { params: Promise<{ id: string }> };

/* How long a coloring page's drawing may still be alive: the draw route's
   maxDuration (300 s) plus a margin, as in coloring-pages.ts. */
const COLORING_DRAW_WINDOW_MS = 6 * 60 * 1000;

/* At most this many positions in `have`: more than any outline holds. */
const WATCH_HAVE_MAX = 200;

/**
 * GET → { book, chapters }
 * GET ?watch=1&have=0,1,2 → the slim form the writing page polls while the
 * book is written in the background: the book's state, every chapter's
 * head, and the text only of finished chapters whose position is not in
 * `have` (the ones the page already shows). Earlier versions are never read.
 */
export async function GET(request: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const searchParams = new URL(request.url).searchParams;
  if (searchParams.get("watch") === "1" && book.format_slug !== "coloring-book") {
    const heads = await listChapterHeads(book.id);
    const have = new Set(
      (searchParams.get("have") ?? "")
        .split(",")
        .slice(0, WATCH_HAVE_MAX)
        .map((value) => value.trim())
        .filter((value) => /^\d{1,6}$/.test(value))
        .map(Number),
    );
    const bodies = await listChapterBodies(
      heads
        .filter((head) => head.status === "ready" && !have.has(head.position))
        .map((head) => head.id),
    );
    const running = runIsLive(book, heads);
    return NextResponse.json({
      book: {
        id: book.id,
        status: book.status,
        running,
        continuing: !running && writingWanted(book, heads),
        error: book.error,
        regenerating: Boolean(book.regen_op),
        regenStarted: book.regen_started === true,
      },
      chapters: heads.map((head) => ({
        id: head.id,
        position: head.position,
        title: head.title,
        status: head.status,
        updatedAt: head.updated_at,
        ...(head.status === "ready"
          ? bodies.has(head.id)
            ? { body: bodies.get(head.id) }
            : {}
          : { body: "" }),
      })),
    });
  }

  /* A chapter regeneration the platform killed is refunded here, once its
     lock has expired, before the chapters are read. */
  if (book.format_slug !== "coloring-book") await settleExpiredRewrites(book.id, userId);
  const chapters = await listChapters(book.id);
  /* Still being written right now (by any tab, by the server's continuation,
     or by a run finishing the chapter it holds), by the same definition the
     generate route uses. The writing page polls this while a run it does
     not hold is going on. */
  const running = runIsLive(book, chapters);
  const coloring = book.format_slug === "coloring-book";

  return NextResponse.json({
    book: {
      id: book.id,
      idea: book.idea,
      formatSlug: book.format_slug,
      title: book.title,
      subtitle: book.subtitle,
      status: book.status,
      running: coloring ? false : running,
      /* Nobody is writing it, and it should go on without a click (a
         hand-over nobody picked up, a run that died, a book never started). */
      continuing: coloring ? false : !running && writingWanted(book, chapters),
      outline: book.outline,
      coverUrl: book.cover_url,
      error: book.error,
      accent: book.accent ?? null,
      theme: resolveTheme(book.format_slug, book.theme, book.id).theme.id,
      /* A whole-book regeneration in progress, and whether Scribe started on it. */
      regenerating: Boolean(book.regen_op),
      regenStarted: book.regen_started === true,
    },
    /* Fields listed one by one: a chapter's earlier versions (previous_body,
       regen_backup) never leave the server. */
    chapters: chapters.map((chapter) => ({
      id: chapter.id,
      position: chapter.position,
      title: chapter.title,
      body: chapter.body,
      status: chapter.status,
      updatedAt: chapter.updated_at,
      rewriting: rewriteLocked(chapter),
      hasPrevious: Boolean(chapter.previous_body),
    })),
  });
}

export async function DELETE(request: Request, { params }: Params) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Ownership is the check that matters: someone else's book is "not found".
  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  /* A generation in flight would keep writing into rows that no longer
     exist, and a picture being drawn would be paid for and dropped. The
     client has to stop it first. */
  const coloring = book.format_slug === "coloring-book";
  const running = book.status === "outlining" || book.status === "writing";
  const pages = coloring ? await listPages(book.id).catch(() => null) : null;
  if (coloring) {
    /* A coloring book stays "writing" for as long as it has pages left to
       draw, and its draws never beat a heartbeat on the book (one picture
       can take minutes). What says a picture is on its way is a page being
       drawn; listPages lets go of one whose request died. Without the
       pages to look at, the book's own last write decides, with the same
       margin the draw route gives a dead drawing. */
    const drawing = pages
      ? pages.some((page) => page.status === "drawing")
      : running && Date.now() - Date.parse(book.updated_at) < COLORING_DRAW_WINDOW_MS;
    if (drawing) return NextResponse.json({ error: "generating" }, { status: 409 });
  } else if (running && !isRunStale(book.updated_at)) {
    /* Same definition of "still running" as the generate route: a run that
       has missed its heartbeats is dead, and deleting the book is safe. */
    return NextResponse.json({ error: "generating" }, { status: 409 });
  }
  const ebookChapters = coloring ? [] : await listChapters(book.id);
  /* A chapter regeneration is writing (and was paid for): its own call
     settles it, refunded or saved, within a few minutes. */
  if (ebookChapters.some((chapter) => rewriteLocked(chapter))) {
    return NextResponse.json({ error: "generating" }, { status: 409 });
  }
  /* A paused whole-book regeneration: its credits come back only if Scribe
     never started on it (same rule as Cancel). Once text has streamed, the
     charge is kept, and its op is marked so it can never start again. */
  const regenOp = !coloring && book.regen_op ? book.regen_op : null;
  const refundRegen = Boolean(regenOp) && book.regen_started !== true;

  /* Credits paid for a book that never produced anything (no finished
     chapter, no drawn page) come back when it is deleted. Anything already
     written or drawn was paid to OpenAI and stays paid. The free book is
     never given back. Only what the author cannot undo decides it:
     - an ebook: the chapter's status, never its text. An author can empty
       every chapter in the studio, but a chapter Scribe wrote stays "ready"
       (see syncOutlineChapters), so a book that was written, exported and
       emptied does not come back free;
     - a coloring book: whether any page was ever drawn. Pages can leave the
       plan with their pictures, so the pictures left today are not enough;
       the book leaves "draft" for good at its first drawing. */
  let nothingMade = false;
  if (book.credit_op && (book.credits_charged ?? 0) > 0) {
    if (coloring) {
      nothingMade =
        book.status === "draft" && pages !== null && !pages.some((page) => page.image_path);
    } else {
      /* Generation never started: its chapter rows are only created by the
         first generate call. Once Scribe has started, text may have streamed
         to the page even if no chapter was saved "ready" (a Stop mid-chapter),
         so that book is no longer "nothing made". */
      nothingMade = ebookChapters.length === 0;
    }
    /* A cover was drawn for it (the welcome cover is drawn alongside the
       first chapter): that image was paid to OpenAI, so the book is not
       "nothing made", or covers could be farmed by create-then-delete. */
    if ((book.cover_candidates ?? []).length > 0 || book.cover_url) nothingMade = false;
  }

  const deleted = await deleteBookForUser(book.id, userId);
  if (!deleted) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  /* The book is gone, so nothing can reach its files any more: its
     downloadable exports, then every picture under its folder (covers,
     coloring pages). Scheduled here, right after the delete, so it runs
     even if the credit bookkeeping below fails; after() runs it once the
     answer is sent, and neither step ever throws. */
  after(async () => {
    await removeBookExports(userId, book.id);
    await removeBookFiles(userId, book.id);
  });

  let refunded = 0;
  if (nothingMade && book.credit_op) {
    // What actually came back: 0 if those credits expired with a past cycle.
    refunded = await refundCredits(userId, book.credit_op, "book_deleted_unwritten").catch((error) => {
      console.error("refund on delete failed", error);
      return 0;
    });
  } else if (book.credit_op) {
    // The charge is kept: its request can never make another book.
    await markPaidBookDeleted(userId, book.credit_op);
  }
  let regenRefunded = 0;
  if (regenOp && refundRegen) {
    regenRefunded = await refundCredits(userId, regenOp, "regen_cancelled").catch((error) => {
      console.error("regeneration refund on delete failed", error);
      return 0;
    });
  } else if (regenOp) {
    await markPaidBookDeleted(userId, regenOp);
  }
  refunded += regenRefunded;
  // The free book's request can never claim it again either.
  if (!book.credit_op && book.request_id) await sealFreeBook(userId, book.request_id);

  return NextResponse.json({ deleted: true, id: book.id, refunded });
}

/**
 * PATCH { theme?, title?, subtitle?, cover_author?, outline?, settings? }
 * (outline and settings: coloring books only)
 * Cheap, text-only edits the studio makes while the author types. None of
 * them touch a model. The accent column follows the theme so anything that
 * reads only `accent` stays right.
 */
export async function PATCH(request: Request, { params }: Params) {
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

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const input =
    typeof payload === "object" && payload ? (payload as Record<string, unknown>) : {};

  const patch: Parameters<typeof updateBook>[1] = {};
  const echo: Record<string, unknown> = {};

  if (input.theme !== undefined) {
    const theme = themesForFormat(book.format_slug).find((item) => item.id === input.theme);
    if (!theme) return NextResponse.json({ error: "invalid_theme" }, { status: 400 });
    patch.theme = theme.id;
    patch.accent = theme.accent;
    echo.theme = theme.id;
    echo.accent = theme.accent;
  }
  if (input.title !== undefined) {
    if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 200) {
      return NextResponse.json({ error: "invalid_title" }, { status: 400 });
    }
    patch.title = input.title.trim();
    echo.title = patch.title;
  }
  if (input.subtitle !== undefined) {
    if (typeof input.subtitle !== "string" || input.subtitle.length > 300) {
      return NextResponse.json({ error: "invalid_subtitle" }, { status: 400 });
    }
    patch.subtitle = input.subtitle.trim() || null;
    echo.subtitle = patch.subtitle;
  }
  if (input.cover_author !== undefined) {
    if (typeof input.cover_author !== "string" || input.cover_author.length > COVER_AUTHOR_MAX) {
      return NextResponse.json({ error: "invalid_author" }, { status: 400 });
    }
    patch.cover_author = input.cover_author.trim() || null;
    echo.cover_author = patch.cover_author;
  }
  /* The plan and the settings belong to coloring books, whose pages are
     drawn one by one (and whose plan is edited while they are drawn). An
     ebook's outline is fixed once the book is paid for: a new outline on an
     ebook followed by "generate" would be a whole new book, written for free
     over the old one. */
  const coloring = book.format_slug === "coloring-book";
  if ((input.outline !== undefined || input.settings !== undefined) && !coloring) {
    return NextResponse.json({ error: "not_a_coloring_book" }, { status: 400 });
  }
  if (input.outline !== undefined) {
    // The plan of a coloring book, edited page by page. Same bounds as at creation.
    const outline = parseOutline(input.outline);
    if (!outline || outline === "invalid") {
      return NextResponse.json({ error: "invalid_outline" }, { status: 400 });
    }
    patch.outline = outline;
    echo.outline = outline;
  }
  if (input.settings !== undefined) {
    const settings = parseColoringSettings(input.settings);
    if (!settings || settings === "invalid") {
      return NextResponse.json({ error: "invalid_settings" }, { status: 400 });
    }
    patch.settings = settings;
    echo.settings = settings;
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "nothing_to_update" }, { status: 400 });
  }

  try {
    await updateBook(book.id, patch);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/theme|accent|cover_/i.test(message)) {
      // The matching migration (0008, 0009 or 0010) has not been applied yet.
      return NextResponse.json({ error: "column_missing" }, { status: 503 });
    }
    throw error;
  }

  return NextResponse.json(echo);
}
