import { createHash } from "crypto";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  getBookForUser,
  getChapter,
  listChapters,
  updateBook,
  type ChapterRow,
  isRunStale,
  rewriteLocked,
} from "@/lib/books";
import { originAllowed } from "@/lib/request-origin";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

type Params = { params: Promise<{ id: string; chapterId: string }> };

/* A chapter is a few thousand words. This is far above any real chapter and
   far below anything that would strain the database or the editor. */
export const CHAPTER_BODY_MAX = 200_000;

/* Same definition of "still running" as the generate route: a book that has
   not been touched for this long is a dead run, and editing it is safe. */

/* How many of its own earlier texts an editor may name (see `sentSinceBase`). */
const SENT_HASHES_MAX = 20;
const SHA256_HEX = /^[0-9a-f]{64}$/;

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Writes the chapter only if it is still at `base`, the version the editor
 * started from, and returns the new version — or null when the chapter has
 * moved on. Without `base` (a page loaded before this check existed) the
 * write is unconditional, as it always was.
 */
async function saveChapterIfUnchanged(
  chapterId: string,
  patch: { body: string; status?: ChapterRow["status"] },
  base: string | undefined,
): Promise<string | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  let query = supabase
    .from("chapters")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", chapterId);
  if (base) query = query.eq("updated_at", base);
  const { data, error } = await query.select("updated_at");
  if (error) throw new Error(error.message);
  const row = (data as { updated_at: string }[] | null)?.[0];
  return row?.updated_at ?? null;
}

/**
 * PATCH { body: string, baseUpdatedAt?: string, sentSinceBase?: string[] } → { updatedAt }
 *
 * Saves the chapter markdown the studio editor produced. Ownership is the
 * check that matters: a book you do not own, or a chapter that is not in
 * that book, is "not found".
 *
 * `baseUpdatedAt` is the version of the chapter the editor's text was built
 * on (the `updatedAt` of the page, then of each save). If the chapter has
 * changed since — another tab, another device, Scribe itself — saving would
 * silently erase that newer text, so nothing is written and the answer is
 * 409 "conflict" with the current version.
 *
 * `sentSinceBase` (optional) lists the SHA-256 of every text this editor sent
 * since `baseUpdatedAt` without hearing back that it was saved. A save can
 * land and its answer still be lost (a dropped connection, a phone asleep):
 * the chapter then moved on, but only to this editor's own text. When the
 * chapter holds exactly one of those texts, or the text being sent, nothing
 * anyone else wrote is in the way, and the save goes on top of it.
 */
export async function PATCH(request: Request, { params }: Params) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id, chapterId } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const chapter = await getChapter(chapterId);
  if (!chapter || chapter.book_id !== book.id) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  /* Scribe is still writing this book: a manual save now would race the
     generator and one of the two would be lost. */
  const running = book.status === "outlining" || book.status === "writing";
  // Same "dead run" rule as the generate and delete routes.
  if (running && !isRunStale(book.updated_at)) {
    return NextResponse.json({ error: "generating" }, { status: 409 });
  }
  /* A whole-book regeneration freezes the text until it ends (finished or
     cancelled), and a chapter regeneration holds its own chapter: a save
     now would be overwritten, or would overwrite the earlier version. */
  if (book.regen_op) {
    return NextResponse.json({ error: "regenerating" }, { status: 409 });
  }
  if (rewriteLocked(chapter)) {
    return NextResponse.json({ error: "generating" }, { status: 409 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const body =
    typeof payload === "object" && payload && "body" in payload
      ? (payload as { body: unknown }).body
      : undefined;
  if (typeof body !== "string") {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  if (body.length > CHAPTER_BODY_MAX) {
    return NextResponse.json({ error: "body_too_large" }, { status: 413 });
  }
  const base =
    typeof payload === "object" && payload && "baseUpdatedAt" in payload
      ? (payload as { baseUpdatedAt: unknown }).baseUpdatedAt
      : undefined;
  if (
    base !== undefined &&
    (typeof base !== "string" || base.length > 64 || !Number.isFinite(Date.parse(base)))
  ) {
    return NextResponse.json({ error: "invalid_version" }, { status: 400 });
  }
  const sentRaw =
    typeof payload === "object" && payload && "sentSinceBase" in payload
      ? (payload as { sentSinceBase: unknown }).sentSinceBase
      : undefined;
  const sentSinceBase = new Set(
    (Array.isArray(sentRaw) ? sentRaw : [])
      .slice(-SENT_HASHES_MAX)
      .filter((hash): hash is string => typeof hash === "string" && SHA256_HEX.test(hash)),
  );

  /* Text the author wrote into a chapter Scribe never finished is a real
     chapter: marked ready, it shows in the preview and the exports, and a
     later resume keeps it instead of wiping it. */
  const written = body.trim().length > 0;
  const patch = written ? { body, status: "ready" as const } : { body };
  let updatedAt = await saveChapterIfUnchanged(chapter.id, patch, base);
  /* The chapter moved on since `base`. A conflict only if what it holds now
     is someone else's text: when it is this editor's own (a save whose
     answer never arrived, sent again from the same base), writing on top of
     it erases nothing. Tried a few times, in case the row moves in between. */
  for (let attempt = 0; !updatedAt && attempt < 3; attempt++) {
    const current = await getChapter(chapter.id);
    if (!current) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const ours = current.body === body || sentSinceBase.has(sha256(current.body));
    if (!ours) {
      return NextResponse.json(
        { error: "conflict", updatedAt: current.updated_at },
        { status: 409 },
      );
    }
    updatedAt = await saveChapterIfUnchanged(chapter.id, patch, current.updated_at);
  }
  if (!updatedAt) {
    const current = await getChapter(chapter.id);
    return NextResponse.json(
      { error: "conflict", updatedAt: current?.updated_at ?? null },
      { status: 409 },
    );
  }

  /* The last missing chapter filled by hand finishes the book. The chapter
     is already saved at this point: a failure here must not answer 500, or
     the editor would send the text again for nothing. The next save of any
     chapter runs this check again. */
  if (written && book.status !== "ready") {
    try {
      const chapters = await listChapters(book.id);
      const complete = chapters.every((item) =>
        item.id === chapter.id ? true : item.status === "ready" && item.body.trim().length > 0,
      );
      if (complete) await updateBook(book.id, { status: "ready", error: null });
    } catch (error) {
      console.error("chapter saved, but the book status check failed", error);
    }
  }

  return NextResponse.json({ updatedAt });
}
