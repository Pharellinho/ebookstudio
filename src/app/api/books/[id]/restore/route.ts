import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  RegenUnavailableError,
  getBookForUser,
  getChapter,
  listChapters,
  swapPreviousBodies,
} from "@/lib/books";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

const RESTORE_LIMIT = 60;
const RESTORE_WINDOW_MS = 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(error: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, ...extra }, { status });
}

/**
 * POST { chapterId?, baseUpdatedAt? } → { swapped, chapters: [{ id, body, updatedAt, hasPrevious }] }
 *
 * "Switch back", free: swaps a chapter's text with the version it had before
 * its last regeneration (and back again: it toggles). Without chapterId,
 * every chapter that has a previous version is switched. No model call, so
 * it costs nothing; the hourly limit only stops a runaway loop.
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) return fail("forbidden", 403);
  const { userId } = await auth();
  if (!userId) return fail("unauthorized", 401);

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) return fail("not_found", 404);

  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const input = payload && typeof payload === "object" ? payload : {};
  const chapterId = input.chapterId;
  if (chapterId !== undefined && chapterId !== null && (typeof chapterId !== "string" || !UUID.test(chapterId))) {
    return fail("invalid_request", 400);
  }
  const base = input.baseUpdatedAt;
  if (
    base !== undefined &&
    base !== null &&
    (typeof base !== "string" || base.length > 64 || !Number.isFinite(Date.parse(base)))
  ) {
    return fail("invalid_version", 400);
  }

  if (book.regen_op) return fail("regenerating", 409);

  if (typeof chapterId === "string") {
    const chapter = await getChapter(chapterId);
    if (!chapter || chapter.book_id !== book.id) return fail("not_found", 404);
  }

  const rate = await checkRateLimit(`books:restore:${userId}`, {
    limit: RESTORE_LIMIT,
    windowMs: RESTORE_WINDOW_MS,
  });
  if (!rate.ok) return fail("rate_limited", 429);

  let swapped: number;
  try {
    swapped = await swapPreviousBodies(
      book.id,
      userId,
      typeof chapterId === "string" ? chapterId : null,
      typeof base === "string" ? base : null,
    );
  } catch (error) {
    if (error instanceof RegenUnavailableError) return fail("regen_unavailable", 503);
    console.error("swap_previous_bodies failed", error);
    return fail("server_unavailable", 500);
  }
  if (swapped < 0) return fail("generating", 409);

  if (swapped === 0) {
    /* Nothing switched: either there is no earlier version, or the editor's
       copy is stale (the chapter changed elsewhere). */
    if (typeof chapterId === "string") {
      const current = await getChapter(chapterId);
      if (current?.previous_body && typeof base === "string" && current.updated_at !== base) {
        return fail("conflict", 409, { updatedAt: current.updated_at });
      }
      if (current?.previous_body && current.rewrite_started_at) return fail("busy", 409);
    }
    return fail("nothing_to_restore", 409);
  }

  const chapters = await listChapters(book.id);
  const changed = chapters.filter((chapter) =>
    typeof chapterId === "string" ? chapter.id === chapterId : true,
  );
  return NextResponse.json({
    swapped,
    chapters: changed.map((chapter) => ({
      id: chapter.id,
      body: chapter.body,
      updatedAt: chapter.updated_at,
      hasPrevious: Boolean(chapter.previous_body),
    })),
  });
}
