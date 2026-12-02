import { NextResponse } from "next/server";
import { refundAttempt } from "@/lib/export/quota";
import { MAX_COLORING_PAGES } from "@/lib/coloring";
import { auth } from "@clerk/nextjs/server";
import { getBookForUser, updateBook } from "@/lib/books";
import { parseColoringSettings } from "@/lib/coloring";
import {
  PAGE_REDRAW_CAP,
  allPagesReady,
  claimPage,
  listPages,
  getPage,
  getPageById,
  updatePage,
  uploadPageArt,
} from "@/lib/coloring-pages";
import { signCoverArt } from "@/lib/covers";
import { drawColoringPage } from "@/lib/generation/coloring-art";
import { openaiConfigured } from "@/lib/generation/openai";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";
import { planAllowsColoring } from "@/lib/billing/plans";
import { loadBilling } from "@/lib/billing/subscription";

type Params = { params: Promise<{ id: string }> };

/* One picture per call; the model takes well under two minutes. */
export const maxDuration = 300;

/* The model call gets this long: maxDuration less half a minute for the
   upload and the writes around it. Past it the page is put back (failed,
   or ready with its earlier picture) by the catch below; a function killed
   at maxDuration never ran that catch and left the page "drawing". */
const DRAW_DEADLINE_MS = (maxDuration - 30) * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("draw_timeout")), ms);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

const LIMIT = 150;
const WINDOW_MS = 60 * 60 * 1000;

/**
 * POST { id?, position, redraw? } → { page }
 *
 * Draws one page of a coloring book. The client calls this once per page,
 * a few at a time. A page already drawn is handed back as is unless
 * `redraw` is asked, and each page can be redrawn a few times at most.
 * `id` names the page itself: its position moves when a line above it is
 * removed from the plan. `position` alone is still read from older tabs.
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const settings = parseColoringSettings(book.settings ?? null);
  if (!settings || settings === "invalid") {
    return NextResponse.json({ error: "no_settings" }, { status: 409 });
  }
  if (!openaiConfigured()) return NextResponse.json({ error: "openai_not_configured" }, { status: 503 });
  if (!planAllowsColoring((await loadBilling(userId)).plan)) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const input = typeof payload === "object" && payload ? (payload as Record<string, unknown>) : {};
  const position = Number(input.position);
  const redraw = input.redraw === true;
  const pageId = typeof input.id === "string" ? input.id : null;
  if (pageId !== null && !UUID.test(pageId)) {
    return NextResponse.json({ error: "invalid_page" }, { status: 400 });
  }
  if (pageId === null && (!Number.isInteger(position) || position < 0)) {
    return NextResponse.json({ error: "invalid_position" }, { status: 400 });
  }

  const page = pageId ? await getPageById(book.id, pageId) : await getPage(book.id, position);
  if (!page) return NextResponse.json({ error: "page_not_found" }, { status: 404 });

  if (page.status === "ready" && !redraw && !page.stale) {
    return NextResponse.json({ page: { ...page, url: await signCoverArt(page.image_path) } });
  }
  /* A page that already has a picture is redrawn, whatever the request
     says: the cap cannot be stepped around by leaving out the flag. */
  if ((redraw || page.image_path) && page.redraws >= PAGE_REDRAW_CAP) {
    return NextResponse.json({ error: "redraw_cap" }, { status: 429 });
  }


  const rate = await checkRateLimit(`coloring:draw:${userId}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rate.ok) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  /* Only one drawing of a page at a time, whatever the client does. */
  const claimed = await claimPage(page.id, ["pending", "failed", "ready"]);
  if (!claimed) return NextResponse.json({ error: "already_drawing" }, { status: 409 });

  /* What one coloring book may draw in total: every page of its plan once,
     plus as many redraws again, on the plan's real size (it can grow up to
     the page ceiling). Removing pages and adding new ones cannot turn one
     paid book into an endless supply of pictures. Counted once the page is
     really ours to draw. */
  const rows = await listPages(book.id).catch(() => []);
  const budget = Math.min(Math.max(settings.pageCount, rows.length), MAX_COLORING_PAGES) * 2;
  const drawnSoFar = await checkRateLimit(`coloring:book-draws:${book.id}`, {
    limit: budget,
    windowMs: 365 * 24 * 60 * 60 * 1000,
  });
  if (!drawnSoFar.ok) {
    await updatePage(page.id, { status: page.image_path ? "ready" : "failed" });
    return NextResponse.json({ error: "draw_budget" }, { status: 429 });
  }
  try {
    const drawn = await withDeadline(
      drawColoringPage({ scene: page.scene, detail: page.detail, settings }),
      DRAW_DEADLINE_MS,
    );
    const path = await uploadPageArt(userId, book.id, drawn.png);
    /* The author may have edited this line while it was being drawn: the
       picture then shows the old text and stays marked as changed. Read by
       id: the row may have moved to another position meanwhile. */
    const current = await getPageById(book.id, page.id);
    const textMoved = current != null && (current.scene !== page.scene || current.detail !== page.detail);
    await updatePage(page.id, {
      status: "ready",
      image_path: path,
      redraws: redraw || page.image_path ? page.redraws + 1 : page.redraws,
      stale: textMoved,
    });
    // Leaves "draft" with its first saved picture (no refund after that).
    if (book.status === "draft") await updateBook(book.id, { status: "writing" });
    if (process.env.NODE_ENV !== "production") {
      console.log(
        `[coloring] page ${(current?.position ?? page.position) + 1} drawn in ${drawn.seconds.toFixed(1)}s, ${drawn.outputTokens ?? "?"} output tokens, ${Math.round(drawn.png.length / 1024)} KB`,
      );
    }
    if (await allPagesReady(book.id)) await updateBook(book.id, { status: "ready" });
    const fresh = await getPageById(book.id, page.id);
    // The book (or this page) was deleted while it was drawn: nothing to hand back.
    if (!fresh) return NextResponse.json({ error: "page_not_found" }, { status: 404 });
    return NextResponse.json({
      page: { ...(fresh ?? page), url: await signCoverArt(path) },
      tokens: drawn.outputTokens,
      seconds: Math.round(drawn.seconds),
    });
  } catch (error) {
    console.error("coloring page failed", error);
    await updatePage(page.id, { status: page.image_path ? "ready" : "failed" });
    // A drawing that produced nothing does not use up the book's budget.
    await refundAttempt(`coloring:book-draws:${book.id}`);
    return NextResponse.json({ error: "page_failed" }, { status: 502 });
  }
}
