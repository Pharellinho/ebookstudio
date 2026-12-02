import "server-only";
import { randomUUID } from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { defaultThemeId, themesForFormat } from "@/lib/book-design";
import type { CoverCandidate } from "@/lib/cover-rules";
import type { BookOutline } from "@/lib/generation/prompts";
import type { ColoringSettings } from "@/lib/coloring";

export type BookRow = {
  id: string;
  user_id: string;
  idea: string;
  format_slug: string;
  title: string | null;
  subtitle: string | null;
  status: "draft" | "outlining" | "writing" | "ready" | "failed";
  outline: BookOutline | null;
  cover_url: string | null;
  error: string | null;
  /** Interior accent colour (#rrggbb). Absent until migration 0008 has run. */
  accent?: string | null;
  /** Chosen interior theme id. Absent until migration 0009 has run; null = default. */
  theme?: string | null;
  /** Legacy columns from migration 0010; unused since full covers replaced the composed ones. */
  cover_art_url?: string | null;
  cover_layout?: string | null;
  cover_art_count?: number | null;
  cover_author?: string | null;
  /** Every generated cover (paths in the private bucket), migration 0011. */
  cover_candidates?: CoverCandidate[] | null;
  /** Three-cover runs spent on this book. */
  cover_runs?: number | null;
  /** The creation request, the credit spend and its amount, migration 0016. */
  request_id?: string | null;
  credit_op?: string | null;
  credits_charged?: number | null;
  /** Per-format settings (coloring books), migration 0012. Null for ebooks. */
  settings?: ColoringSettings | null;
  /** The writing run that holds the book, or the mark a Stop left (migration 0017). */
  run_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type ChapterRow = {
  id: string;
  book_id: string;
  position: number;
  title: string;
  body: string;
  status: "pending" | "writing" | "ready" | "failed";
  created_at: string;
  updated_at: string;
};

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

export async function createBook(input: {
  userId: string;
  idea: string;
  formatSlug: string;
  title?: string | null;
  subtitle?: string | null;
  outline?: BookOutline | null;
  /** The name drawn on the cover; null when the author has not said. */
  coverAuthor?: string | null;
  settings?: ColoringSettings | null;
  status?: BookRow["status"];
  /** The client's id for this creation: the same id twice is one book. */
  requestId?: string | null;
  /** The credit spend that paid for it, and how much. */
  creditOp?: string | null;
  creditsCharged?: number;
}): Promise<BookRow> {
  /* The id is minted here rather than by the database so the interior theme
     can be derived from it before the insert — same id, same theme, always. */
  const id = randomUUID();
  const themeId = defaultThemeId(input.formatSlug, id);
  const accent =
    themesForFormat(input.formatSlug).find((theme) => theme.id === themeId)?.accent ??
    themesForFormat(input.formatSlug)[0].accent;

  type BookInsert = {
    id: string;
    user_id: string;
    idea: string;
    format_slug: string;
    title: string | null;
    subtitle: string | null;
    outline: BookOutline | null;
    status: BookRow["status"];
    accent?: string;
    theme?: string;
    cover_author?: string | null;
    settings?: ColoringSettings | null;
    request_id?: string | null;
    credit_op?: string | null;
    credits_charged?: number;
  };
  const base: BookInsert = {
    id,
    user_id: input.userId,
    idea: input.idea,
    format_slug: input.formatSlug,
    title: input.title ?? null,
    subtitle: input.subtitle ?? null,
    outline: input.outline ?? null,
    status: input.status ?? "draft",
    ...(input.requestId
      ? { request_id: input.requestId, credit_op: input.creditOp ?? null, credits_charged: input.creditsCharged ?? 0 }
      : {}),
  };

  const insert = (row: BookInsert) =>
    admin().from("books").insert(row).select("*").single();

  /* Until migrations 0008/0009 have been applied the columns do not exist.
     Creating a book must keep working meanwhile: drop the missing column and
     try again; the values are then derived at read time. */
  const withAuthor = input.coverAuthor ? { cover_author: input.coverAuthor } : {};
  const withSettings = input.settings ? { settings: input.settings } : {};
  let { data, error } = await insert({ ...base, ...withAuthor, ...withSettings, accent, theme: themeId });
  if (error && /settings/i.test(error.message)) {
    console.warn("books.settings column missing — run supabase/migrations/0012_books_settings.sql");
    ({ data, error } = await insert({ ...base, ...withAuthor, accent, theme: themeId }));
  }
  if (error && /cover_author/i.test(error.message)) {
    console.warn("books.cover_author column missing — run supabase/migrations/0010_book_covers.sql");
    ({ data, error } = await insert({ ...base, accent, theme: themeId }));
  }
  if (error && /theme/i.test(error.message)) {
    console.warn("books.theme column missing — run supabase/migrations/0009_books_theme.sql");
    ({ data, error } = await insert({ ...base, accent }));
  }
  if (error && /accent/i.test(error.message)) {
    console.warn("books.accent column missing — run supabase/migrations/0008_books_accent.sql");
    ({ data, error } = await insert(base));
  }

  if (error || !data) {
    const err = new Error(error?.message ?? "Failed to create book") as Error & { code?: string };
    err.code = error?.code;
    throw err;
  }
  return data as BookRow;
}

/** The book a creation request already made, if any (double click, retry). */
export async function getBookByRequest(userId: string, requestId: string): Promise<BookRow | null> {
  const { data, error } = await admin()
    .from("books")
    .select("*")
    .eq("user_id", userId)
    .eq("request_id", requestId)
    .maybeSingle();
  if (error) return null;
  return (data as BookRow | null) ?? null;
}

export async function getBookForUser(
  bookId: string,
  userId: string,
): Promise<BookRow | null> {
  const { data, error } = await admin()
    .from("books")
    .select("*")
    .eq("id", bookId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as BookRow | null) ?? null;
}

export async function listChapters(bookId: string): Promise<ChapterRow[]> {
  const { data, error } = await admin()
    .from("chapters")
    .select("*")
    .eq("book_id", bookId)
    .order("position", { ascending: true });

  if (error) throw new Error(error.message);
  return (data as ChapterRow[]) ?? [];
}

export async function updateBook(
  bookId: string,
  patch: Partial<{
    title: string | null;
    subtitle: string | null;
    status: BookRow["status"];
    outline: BookOutline | null;
    cover_url: string | null;
    error: string | null;
    accent: string;
    theme: string;
    cover_author: string | null;
    cover_candidates: CoverCandidate[];
    settings: ColoringSettings | null;
  }>,
): Promise<void> {
  const { error } = await admin()
    .from("books")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", bookId);

  if (error) throw new Error(error.message);
}

/** Bumps updated_at so a generation in progress never looks abandoned. */
/** How many books an account holds, deleted ones excluded by being gone. */
export async function countBooksForUser(userId: string): Promise<number> {
  const { count, error } = await admin()
    .from("books")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function touchBook(bookId: string): Promise<void> {
  const { error } = await admin()
    .from("books")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", bookId);

  if (error) throw new Error(error.message);
}

/* A writing run beats this often: the book (and the chapter it holds) get a
   fresh updated_at even while one long OpenAI call is streaming. */
export const RUN_HEARTBEAT_MS = 10_000;

/* A run that has not beaten for this long is dead, not busy: the platform
   cut the function, or it crashed. Six missed beats, so a slow database
   write never makes a live run look dead, and a dead one frees the book
   within a minute instead of locking it behind "still being written". */
export const RUN_STALE_AFTER_MS = 60_000;

const RUNNING_STATUSES = ["outlining", "writing"] as const;

/** True when a run that last wrote at `updatedAt` can be treated as dead. */
export function isRunStale(updatedAt: string | null | undefined): boolean {
  const last = Date.parse(updatedAt ?? "");
  return !Number.isFinite(last) || Date.now() - last > RUN_STALE_AFTER_MS;
}

/* The status says a book is being written; books.run_id says by WHICH run:
   the id the page sent with its request. Every write a run makes requires
   its own id, so a run that lost the book (stopped, then resumed by a new
   request) can neither write over the new run nor hand its book back to
   draft. Until migration 0017 has been applied the column does not exist:
   runs then go by the status alone, as before, and this flag stops asking
   after the first refusal. */
let runIdColumn = true;

function runIdMissing(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message && /run_id/i.test(error.message));
}

/* Runs a query with the run_id condition, and once more without it when the
   column does not exist yet. */
async function withRunId<T extends { error: { message: string } | null }>(
  query: (useRunId: boolean) => PromiseLike<T>,
): Promise<T> {
  const first = await query(runIdColumn);
  if (!runIdColumn || !runIdMissing(first.error)) return first;
  console.warn("books.run_id column missing — run supabase/migrations/0017_books_run_id.sql");
  runIdColumn = false;
  return query(false);
}

/* What a Stop leaves on a book nobody is writing yet: the request it gave
   up on, which must not start writing when it arrives a moment later. */
function cancelMark(attempt: string): string {
  return `cancel:${attempt}`;
}

/** True when the reader already pressed Stop on this request (see stopBookRun). */
export function runCancelled(book: Pick<BookRow, "run_id">, attempt: string): boolean {
  return book.run_id === cancelMark(attempt);
}

/**
 * Takes the book for one writing run, named `runId`. The update only matches
 * if the book is still idle (draft or failed), or still a dead run when
 * `stale` is set, and still carries the run_id the caller read: two requests
 * that read the same row at the same moment cannot both start writing (and
 * both pay for) the same chapters, and a Stop that lands between the read
 * and the claim wins.
 */
export async function claimBookRun(
  bookId: string,
  input: {
    stale: boolean;
    status: "outlining" | "writing";
    runId: string;
    /** run_id as the caller read it; undefined when the column is missing. */
    seenRunId: string | null | undefined;
  },
): Promise<boolean> {
  const now = new Date();
  const { data, error } = await withRunId((useRunId) => {
    let query = admin()
      .from("books")
      .update({
        status: input.status,
        error: null,
        updated_at: now.toISOString(),
        ...(useRunId ? { run_id: input.runId } : {}),
      })
      .eq("id", bookId);
    query = input.stale
      ? query
          .in("status", [...RUNNING_STATUSES])
          .lt("updated_at", new Date(now.getTime() - RUN_STALE_AFTER_MS).toISOString())
      : query.in("status", ["draft", "failed"]);
    if (useRunId && input.seenRunId !== undefined) {
      query = input.seenRunId ? query.eq("run_id", input.seenRunId) : query.is("run_id", null);
    }
    return query.select("id");
  });
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/**
 * Writes to a book only while run `runId` still has it (status outlining or
 * writing, and its run_id), and bumps updated_at. An empty patch is the
 * run's heartbeat. False means the run no longer has the book: it was
 * stopped, taken over or deleted.
 */
export async function updateRunningBook(
  bookId: string,
  runId: string,
  patch: Partial<{
    title: string | null;
    subtitle: string | null;
    status: "outlining" | "writing";
    outline: BookOutline | null;
  }> = {},
): Promise<boolean> {
  const { data, error } = await withRunId((useRunId) => {
    let query = admin()
      .from("books")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", bookId)
      .in("status", [...RUNNING_STATUSES]);
    if (useRunId) query = query.eq("run_id", runId);
    return query.select("id");
  });
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/**
 * Saves an outline that a stopped run had already paid for, but only on a
 * book that still has none. The run that has the book now may have drawn up
 * its own outline and written chapters from it; replacing that outline
 * would make the next resume throw those chapters away.
 */
export async function saveOutlineIfMissing(
  bookId: string,
  saved: { title: string | null; subtitle: string | null; outline: BookOutline },
): Promise<void> {
  const { error } = await admin()
    .from("books")
    .update({ ...saved, updated_at: new Date().toISOString() })
    .eq("id", bookId)
    .is("outline", null);
  if (error) throw new Error(error.message);
}

/**
 * Hands a running book back: status draft, no error. With a `failure` code
 * the book is marked failed instead. Only a running book is touched, so a
 * book that is already finished, failed or stopped keeps its status. True
 * when it was running.
 *
 * - `runId`: a run handing back its own book (a pause between two calls,
 *   a reader who left, a failure). Only that run's book is touched.
 * - Without `runId`: the reader's Stop. `cancel` names the request the page
 *   is giving up on. If that request has not taken the book yet, the book
 *   is marked so it never will (it may still be on its way: auth and two
 *   reads stand between a request and its claim). If it has, only that run
 *   is stopped, never one another tab started. Without `cancel` (Continue
 *   here), whatever run has the book is stopped.
 */
export async function stopBookRun(
  bookId: string,
  options: { runId?: string; failure?: string; cancel?: string } = {},
): Promise<boolean> {
  const { runId, failure, cancel } = options;

  // The mark first: a request that claims after it fails, one that claimed before is stopped below.
  if (!runId && cancel && runIdColumn) {
    const { error } = await admin()
      .from("books")
      .update({ run_id: cancelMark(cancel) })
      .eq("id", bookId)
      .in("status", ["draft", "failed"]);
    // A missing column is found and remembered by the stop just below.
    if (error && !runIdMissing(error)) throw new Error(error.message);
  }

  const owner = runId ?? cancel;
  const { data, error } = await withRunId((useRunId) => {
    let query = admin()
      .from("books")
      .update({
        status: failure ? "failed" : "draft",
        error: failure ?? null,
        updated_at: new Date().toISOString(),
        ...(useRunId ? { run_id: null } : {}),
      })
      .eq("id", bookId)
      .in("status", [...RUNNING_STATUSES]);
    if (useRunId && owner) query = query.eq("run_id", owner);
    return query.select("id");
  });
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/**
 * Takes one chapter for writing. Only a pending chapter can be taken, so if
 * two runs ever reach the same chapter, one of them writes it and the other
 * stops, instead of both buying it from OpenAI.
 */
export async function claimChapter(chapterId: string): Promise<boolean> {
  const { data, error } = await admin()
    .from("chapters")
    .update({ status: "writing", body: "", updated_at: new Date().toISOString() })
    .eq("id", chapterId)
    .eq("status", "pending")
    .select("id");
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/** The heartbeat of the chapter a run is writing (see RUN_HEARTBEAT_MS). */
export async function touchChapter(chapterId: string): Promise<void> {
  const { error } = await admin()
    .from("chapters")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", chapterId)
    .eq("status", "writing");
  if (error) throw new Error(error.message);
}

/**
 * Puts a chapter the run was writing back to pending, with no text: half a
 * chapter is not finished work, and a chapter left "writing" would keep the
 * book looking busy for a minute.
 */
export async function releaseChapter(chapterId: string): Promise<void> {
  const { error } = await admin()
    .from("chapters")
    .update({ status: "pending", body: "", updated_at: new Date().toISOString() })
    .eq("id", chapterId)
    .eq("status", "writing");
  if (error) throw new Error(error.message);
}

/**
 * True when the chapter rows still describe this outline, position by
 * position. A book whose outline no longer matches its chapters is a new
 * book: its old chapters are about to be replaced, not resumed.
 */
export function chaptersMatchOutline(
  chapters: Pick<ChapterRow, "position" | "title">[],
  outline: BookOutline | null | undefined,
): boolean {
  if (!outline || !Array.isArray(outline.chapters)) return false;
  return (
    chapters.length === outline.chapters.length &&
    chapters.every(
      (chapter, index) =>
        chapter.position === index && chapter.title === outline.chapters[index].title,
    )
  );
}

/**
 * Lines the chapters table up with the outline. Finished chapters are kept,
 * so retrying a book that died halfway resumes instead of paying OpenAI a
 * second time for work that was already delivered. A finished chapter stays
 * finished even when the author has emptied it in the studio: Scribe writes
 * each chapter once, and emptying chapters then resuming must not turn into
 * free rewrites with no hourly limit (rewriting is a Pro tool of its own).
 */
export async function syncOutlineChapters(
  bookId: string,
  outline: BookOutline,
): Promise<ChapterRow[]> {
  const supabase = admin();
  const existing = await listChapters(bookId);

  const samePlan =
    existing.length === outline.chapters.length &&
    existing.every(
      (chapter, index) =>
        chapter.position === index &&
        chapter.title === outline.chapters[index].title,
    );

  if (samePlan) {
    const unfinished = existing.filter((chapter) => chapter.status !== "ready");
    const unfinishedIds = new Set(unfinished.map((chapter) => chapter.id));

    for (const chapter of unfinished) {
      await updateChapter(chapter.id, { status: "pending", body: "" });
    }

    return existing.map((chapter) =>
      unfinishedIds.has(chapter.id)
        ? { ...chapter, status: "pending" as const, body: "" }
        : chapter,
    );
  }

  // The outline changed, so the old chapters no longer describe this book.
  await supabase.from("chapters").delete().eq("book_id", bookId);

  const rows = outline.chapters.map((chapter, index) => ({
    book_id: bookId,
    position: index,
    title: chapter.title,
    body: "",
    status: "pending" as const,
  }));

  const { data, error } = await supabase
    .from("chapters")
    .insert(rows)
    .select("*")
    .order("position", { ascending: true });

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to create chapters");
  }

  return data as ChapterRow[];
}

/** One chapter by id. Callers must check `book_id` against a book the user owns. */
export async function getChapter(chapterId: string): Promise<ChapterRow | null> {
  const { data, error } = await admin()
    .from("chapters")
    .select("*")
    .eq("id", chapterId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as ChapterRow | null) ?? null;
}

export async function updateChapter(
  chapterId: string,
  patch: Partial<{
    title: string;
    body: string;
    status: ChapterRow["status"];
  }>,
): Promise<void> {
  const { error } = await admin()
    .from("chapters")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", chapterId);

  if (error) throw new Error(error.message);
}

/**
 * Spends one of the book's cover runs before any model call. The update only
 * succeeds if the count is still what we read, so two requests racing for the
 * last run cannot both get it, and a run that fails after this point has
 * still been spent — the cap is strict.
 */
export async function reserveCoverRun(
  bookId: string,
  currentRuns: number,
  cap: number,
): Promise<boolean> {
  if (currentRuns >= cap) return false;
  const { data, error } = await admin()
    .from("books")
    .update({ cover_runs: currentRuns + 1, updated_at: new Date().toISOString() })
    .eq("id", bookId)
    .eq("cover_runs", currentRuns)
    .select("id");
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/**
 * Deletes a book and, by cascade, its chapters. The owner filter is part of
 * the DELETE itself, so even a caller that skipped the ownership check could
 * not remove someone else's book. Returns false when nothing matched.
 */
export async function deleteBookForUser(
  bookId: string,
  userId: string,
): Promise<boolean> {
  const { data, error } = await admin()
    .from("books")
    .delete()
    .eq("id", bookId)
    .eq("user_id", userId)
    .select("id");

  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

export async function listBooksForUser(
  userId: string,
  limit = 50,
): Promise<BookRow[]> {
  const { data, error } = await admin()
    .from("books")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (error) throw new Error(error.message);
  return (data as BookRow[]) ?? [];
}

export type UserBookStats = {
  totalBooks: number;
  chaptersGenerated: number;
  wordsWritten: number;
  readyBooks: number;
};

export async function getUserBookStats(userId: string): Promise<UserBookStats> {
  // Two columns are enough to count; `select *` dragged every outline and
  // cover list across the wire on each dashboard visit.
  const { data: bookRows, error: booksError } = await admin()
    .from("books")
    .select("id, status")
    .eq("user_id", userId)
    .limit(200);
  if (booksError) throw new Error(booksError.message);
  const books = (bookRows ?? []) as Pick<BookRow, "id" | "status">[];
  if (books.length === 0) {
    return {
      totalBooks: 0,
      chaptersGenerated: 0,
      wordsWritten: 0,
      readyBooks: 0,
    };
  }

  const bookIds = books.map((book) => book.id);
  const { data: chapters, error } = await admin()
    .from("chapters")
    .select("body, status, book_id")
    .in("book_id", bookIds);

  if (error) throw new Error(error.message);

  const chapterRows = chapters ?? [];
  const readyChapters = chapterRows.filter((chapter) => chapter.status === "ready");
  const wordsWritten = readyChapters.reduce((sum, chapter) => {
    const body = typeof chapter.body === "string" ? chapter.body : "";
    const words = body.trim() ? body.trim().split(/\s+/).length : 0;
    return sum + words;
  }, 0);

  return {
    totalBooks: books.length,
    chaptersGenerated: readyChapters.length,
    wordsWritten,
    readyBooks: books.filter((book) => book.status === "ready").length,
  };
}
