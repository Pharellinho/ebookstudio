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
  /** The whole-book regeneration in progress (its credit op), and whether a
      generate call has claimed it yet (migration 0018). Absent before 0018. */
  regen_op?: string | null;
  regen_started?: boolean | null;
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
  /** Migration 0018. Server-only: never sent to the page (map fields explicitly). */
  previous_body?: string | null;
  regen_backup?: string | null;
  rewrite_op?: string | null;
  rewrite_started_at?: string | null;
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

export type ChapterHead = Pick<ChapterRow, "id" | "position" | "title" | "status" | "updated_at">;

/* The writing page polls a book every few seconds while it is written in
   the background. listChapters reads every column, earlier versions
   included: megabytes a minute for a long book. These two read only what
   the page shows, and the bodies only of the chapters it does not have. */
export async function listChapterHeads(bookId: string): Promise<ChapterHead[]> {
  const { data, error } = await admin()
    .from("chapters")
    .select("id, position, title, status, updated_at")
    .eq("book_id", bookId)
    .order("position", { ascending: true });

  if (error) throw new Error(error.message);
  return (data as ChapterHead[]) ?? [];
}

/** The text of these chapters, by id. Callers pass ids of a book the user owns. */
export async function listChapterBodies(ids: string[]): Promise<Map<string, string>> {
  const bodies = new Map<string, string>();
  if (ids.length === 0) return bodies;
  const { data, error } = await admin().from("chapters").select("id, body").in("id", ids);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Pick<ChapterRow, "id" | "body">[]) {
    bodies.set(row.id, typeof row.body === "string" ? row.body : "");
  }
  return bodies;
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
export function cancelMark(attempt: string): string {
  return `cancel:${attempt}`;
}

/** True when the reader already pressed Stop on this request (see stopBookByAuthor). */
export function runCancelled(book: Pick<BookRow, "run_id">, attempt: string): boolean {
  return book.run_id === cancelMark(attempt);
}

/* What a slice leaves on the book when it ends with progress and the rest
   is still to write: status draft, run_id "next:<uuid>". The next slice
   (the page that watches, or the server's own continuation) claims the book
   by that exact value, so only one of them takes it. A run id never holds a
   ":", so a mark can never be mistaken for a run. */
const HANDOFF_PREFIX = "next:";

/* A hand-over nobody picked up within this long: the continuation request
   was lost (a deploy, the platform, a missing secret). The page waits 15 s
   before the server continues, so this leaves both of them their turn. */
const HANDOFF_STALLED_MS = 45_000;

/* Older than this, a stalled book is left alone until the author opens it:
   nobody is waiting for it, and it must never start spending on its own. */
const STALLED_KICK_MAX_AGE_MS = 24 * 3600_000;

/* A book paid for and never started (the tab closed while it was being
   created) starts by itself when it is opened, but only within this window. */
const NEVER_STARTED_WINDOW_MS = 24 * 3600_000;

/* A run that died (the platform cut it off) goes on by itself when the book
   is opened, but only within this window of its last beat. A book left
   "writing" for weeks has an author who moved on: it waits for Resume
   rather than start spending the moment it is looked at. */
const DEAD_RUN_WINDOW_MS = 24 * 3600_000;

/** A fresh hand-over mark for the slice that ends now. */
export function handoffMark(): string {
  return `${HANDOFF_PREFIX}${randomUUID()}`;
}

/** True when the book is between two slices, waiting for the next one. */
export function isHandoffMark(runId?: string | null): boolean {
  return typeof runId === "string" && runId.startsWith(HANDOFF_PREFIX);
}

/** True when the author's Stop is the last thing that happened to the book. */
export function isStopMark(runId?: string | null): boolean {
  return typeof runId === "string" && runId.startsWith("cancel:");
}

/**
 * Still being written right now (by any tab, by the server's continuation,
 * or by a run finishing the chapter it holds), by the same definition the
 * generate route uses to refuse a second run.
 */
export function runIsLive(
  book: Pick<BookRow, "status" | "updated_at">,
  chapters: Pick<ChapterRow, "status" | "updated_at">[],
): boolean {
  return (
    ((book.status === "outlining" || book.status === "writing") && !isRunStale(book.updated_at)) ||
    chapters.some((chapter) => chapter.status === "writing" && !isRunStale(chapter.updated_at))
  );
}

/**
 * True when nobody is writing the book and it should go on without a click:
 * a slice handed it over, a run died mid-slice in the last day, or it was
 * paid for in the last day and never started. Never after the author's
 * Stop, never for a coloring book, and never for a regeneration that was
 * armed but not started (it stays refundable until the author starts it).
 * The generate route asks the same question before any automatic claim.
 */
export function writingWanted(
  book: Pick<BookRow, "format_slug" | "status" | "run_id" | "updated_at" | "created_at" | "regen_op">,
  chapters: Pick<ChapterRow, "status" | "updated_at">[],
): boolean {
  if (book.format_slug === "coloring-book") return false;
  if (chapters.some((chapter) => chapter.status === "writing" && !isRunStale(chapter.updated_at))) {
    return false;
  }
  if (book.status === "outlining" || book.status === "writing") {
    return (
      isRunStale(book.updated_at) &&
      !isStopMark(book.run_id) &&
      Date.now() - Date.parse(book.updated_at) < DEAD_RUN_WINDOW_MS
    );
  }
  if (book.status !== "draft") return false;
  if (isHandoffMark(book.run_id)) return true;
  return (
    book.run_id == null &&
    chapters.length === 0 &&
    !book.regen_op &&
    Date.now() - Date.parse(book.created_at) < NEVER_STARTED_WINDOW_MS
  );
}

/**
 * For the book lists, which read no chapters: true when the writing should
 * be going on and visibly is not (a hand-over nobody picked up, or a run
 * that stopped beating). Opening the list then nudges it on. Only books
 * touched in the last day: an old one waits for its author.
 */
export function writingStalled(
  book: Pick<BookRow, "format_slug" | "status" | "run_id" | "updated_at">,
  now = Date.now(),
): boolean {
  if (book.format_slug === "coloring-book") return false;
  const age = now - Date.parse(book.updated_at);
  if (!Number.isFinite(age) || age > STALLED_KICK_MAX_AGE_MS) return false;
  if (book.status === "draft") return isHandoffMark(book.run_id) && age > HANDOFF_STALLED_MS;
  if (book.status === "outlining" || book.status === "writing") {
    return age > RUN_STALE_AFTER_MS && !isStopMark(book.run_id);
  }
  return false;
}

/** The status a list shows: a book between two slices is still "writing". */
export function listedStatus(book: Pick<BookRow, "status" | "run_id">): BookRow["status"] {
  return book.status === "draft" && isHandoffMark(book.run_id) ? "writing" : book.status;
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
    /** A whole-book regeneration: mark that Scribe started on it (migration 0018). */
    markRegenStarted?: boolean;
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
        ...(input.markRegenStarted ? { regen_started: true } : {}),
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
 * - `runId`: a run handing back its own book (a pause between two slices,
 *   a deadline, a failure). Only that run's book is touched. With `next`
 *   (a hand-over mark, see handoffMark) the book is left waiting for its
 *   next slice instead of idle; `next` is refused without `runId`.
 * - Without `runId`: whatever run has the book is stopped. The author's
 *   Stop no longer comes through here but through stopBookByAuthor, which
 *   also leaves a lasting mark; the `cancel` branch below is kept for a
 *   caller that only wants this one request blocked: if that request has
 *   not taken the book yet, the book is marked so it never will, and if it
 *   has, only that run is stopped.
 */
export async function stopBookRun(
  bookId: string,
  options: { runId?: string; failure?: string; cancel?: string; next?: string } = {},
): Promise<boolean> {
  const { runId, failure, cancel, next } = options;
  if (next !== undefined && !runId) throw new Error("stopBookRun: a hand-over needs the run that hands over");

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
        ...(useRunId ? { run_id: next ?? null } : {}),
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
 * The author's Stop, for the whole book, whoever is writing it: this page,
 * another tab, or the server's own continuation. The book is left with a
 * lasting mark, `cancel:<attempt>`, which:
 * - makes every claim fail its compare-and-set (each compares the run_id
 *   it read);
 * - makes a running slice's hand-over fail (it needs its own run_id and a
 *   running status), so no continuation is ever requested;
 * - fails the continuation's own pre-check if one is already on its way;
 * - makes the running slice's next heartbeat (at most 10 s) or chapter
 *   save find the book no longer its own: it stops OpenAI and puts the half
 *   chapter back to pending.
 * `attempt` is the page's own request: if it is still on its way, it is
 * refused on arrival ("stopped"). True when anything changed.
 */
export async function stopBookByAuthor(bookId: string, attempt?: string): Promise<boolean> {
  /* Before migration 0017 there is no run_id to mark: stop whatever runs,
     as before. */
  if (!runIdColumn) return stopBookRun(bookId);
  const mark = cancelMark(attempt ?? randomUUID());
  let changed = false;
  for (let round = 0; round < 3; round++) {
    // (a) A run holds the book (any run: this page's, another tab's, the server's continuation).
    const a = await admin()
      .from("books")
      .update({ status: "draft", error: null, run_id: mark, updated_at: new Date().toISOString() })
      .eq("id", bookId)
      .in("status", [...RUNNING_STATUSES])
      .select("id");
    if (a.error) {
      if (runIdMissing(a.error)) {
        console.warn("books.run_id column missing — run supabase/migrations/0017_books_run_id.sql");
        runIdColumn = false;
        return stopBookRun(bookId);
      }
      throw new Error(a.error.message);
    }
    // (b) Nobody holds it (between slices, or not started): the mark replaces a hand-over mark.
    const b = await admin()
      .from("books")
      .update({ run_id: mark })
      .eq("id", bookId)
      .in("status", ["draft", "failed"])
      .select("id");
    if (b.error) throw new Error(b.error.message);
    changed = changed || (a.data?.length ?? 0) > 0 || (b.data?.length ?? 0) > 0;
    // (c) Verify: closes the window where a claim or a hand-over lands between (a) and (b).
    const { data: row, error } = await admin()
      .from("books")
      .select("status, run_id")
      .eq("id", bookId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const seen = row as Pick<BookRow, "status" | "run_id"> | null;
    if (!seen || seen.status === "ready" || seen.run_id === mark) return changed;
  }
  console.warn(`stop: book ${bookId} kept changing hands; mark not confirmed`);
  return changed;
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
 * Saves a chapter the run has just written, but only while it still holds
 * it (status "writing"). False when it was let go meanwhile: a Stop put it
 * back to pending, or a cancelled regeneration restored its earlier text. A
 * late run can then never overwrite a chapter that someone else settled.
 */
export async function saveWrittenChapter(
  chapterId: string,
  patch: { title: string; body: string; status: "ready" },
): Promise<boolean> {
  const { data, error } = await admin()
    .from("chapters")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", chapterId)
    .eq("status", "writing")
    .select("id");
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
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

/* ── Paid regeneration (migration 0018) ─────────────────────────────────
   Every function below moves credits inside the database, in the same
   transaction as the change to the book: see supabase/migrations/
   0018_regeneration.sql. Before that migration is applied, the functions
   and columns do not exist: the calls throw RegenUnavailableError, which
   the routes answer as 503 "regen_unavailable" with nothing charged. */

/** How long a chapter regeneration may hold its chapter before it counts as dead. */
export const REWRITE_LOCK_MS = 6 * 60_000;

/** True while a chapter regeneration holds this chapter (and has not expired). */
export function rewriteLocked(chapter: Pick<ChapterRow, "rewrite_started_at">): boolean {
  const started = Date.parse(chapter.rewrite_started_at ?? "");
  return Number.isFinite(started) && Date.now() - started < REWRITE_LOCK_MS;
}

/** Migration 0018 has not been applied: regeneration is unavailable, nothing was charged. */
export class RegenUnavailableError extends Error {
  constructor(detail: string) {
    super(`regeneration unavailable (run supabase/migrations/0018_regeneration.sql): ${detail}`);
    this.name = "RegenUnavailableError";
  }
}

let warnedRegenMissing = false;

function regenFailure(name: string, error: { message?: string; code?: string }): Error {
  const message = error.message ?? "";
  // PGRST202: function not found in the schema cache; 42883: undefined function; 42703: undefined column.
  if (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.code === "42703" ||
    /could not find the function|does not exist|regen_op|regen_started|previous_body|regen_backup|rewrite_op|rewrite_started_at/i.test(
      message,
    )
  ) {
    if (!warnedRegenMissing) {
      warnedRegenMissing = true;
      console.error(`${name}: migration 0018 missing — run supabase/migrations/0018_regeneration.sql`, message);
    }
    return new RegenUnavailableError(message);
  }
  return new Error(`${name}: ${message}`);
}

function firstRow<T>(data: unknown): T | null {
  return ((Array.isArray(data) ? data[0] : data) as T | null) ?? null;
}

export type StartBookRegenOutcome =
  | "armed"
  | "held"
  | "spent"
  | "busy"
  | "empty"
  | "insufficient"
  | "not_found";

/** Checks, spends and arms a whole-book regeneration in one transaction. */
export async function startBookRegeneration(input: {
  bookId: string;
  userId: string;
  op: string;
  amount: number;
  meta: Record<string, unknown>;
}): Promise<{ outcome: StartBookRegenOutcome; balance: number }> {
  const { data, error } = await admin().rpc("start_book_regeneration", {
    p_book: input.bookId,
    p_user: input.userId,
    p_op: input.op,
    p_amount: input.amount,
    p_meta: input.meta,
  });
  if (error) throw regenFailure("start_book_regeneration", error);
  const row = firstRow<{ outcome: StartBookRegenOutcome; balance: number }>(data);
  if (!row) throw new Error("start_book_regeneration: no result");
  return { outcome: row.outcome, balance: Number(row.balance ?? 0) };
}

/**
 * Ends a whole-book regeneration ("done", "rollback" or "cancel"; see the
 * migration). newChapters is -1 when the database refused (not this run,
 * a live run still holds the book, …).
 */
export async function endBookRegeneration(
  bookId: string,
  userId: string,
  op: string,
  outcome: "done" | "rollback" | "cancel",
  runId: string | null = null,
): Promise<{ newChapters: number; refunded: number }> {
  const { data, error } = await admin().rpc("end_book_regeneration", {
    p_book: bookId,
    p_user: userId,
    p_op: op,
    p_outcome: outcome,
    p_run: runId,
  });
  if (error) throw regenFailure("end_book_regeneration", error);
  const row = firstRow<{ new_chapters: number; refunded: number }>(data);
  if (!row) throw new Error("end_book_regeneration: no result");
  return { newChapters: Number(row.new_chapters), refunded: Number(row.refunded ?? 0) };
}

export type StartChapterRewriteOutcome =
  | "claimed"
  | "in_progress"
  | "done"
  | "spent"
  | "busy"
  | "conflict"
  | "insufficient"
  | "not_found";

/** Checks, spends and claims a chapter regeneration in one transaction. */
export async function startChapterRewrite(input: {
  bookId: string;
  chapterId: string;
  userId: string;
  op: string;
  amount: number;
  baseUpdatedAt: string;
  meta: Record<string, unknown>;
}): Promise<{ outcome: StartChapterRewriteOutcome; balance: number; body: string | null; updatedAt: string | null }> {
  const { data, error } = await admin().rpc("start_chapter_rewrite", {
    p_book: input.bookId,
    p_chapter: input.chapterId,
    p_user: input.userId,
    p_op: input.op,
    p_amount: input.amount,
    p_base: input.baseUpdatedAt,
    p_meta: input.meta,
  });
  if (error) throw regenFailure("start_chapter_rewrite", error);
  const row = firstRow<{
    outcome: StartChapterRewriteOutcome;
    balance: number;
    body: string | null;
    updated_at: string | null;
  }>(data);
  if (!row) throw new Error("start_chapter_rewrite: no result");
  return {
    outcome: row.outcome,
    balance: Number(row.balance ?? 0),
    body: row.body ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

/** Saves the new text of a chapter regeneration (see the migration for the three outcomes). */
export async function finishChapterRewrite(
  chapterId: string,
  op: string,
  baseUpdatedAt: string,
  body: string,
): Promise<{ outcome: "saved" | "kept_yours" | "lost"; updatedAt: string | null }> {
  const { data, error } = await admin().rpc("finish_chapter_rewrite", {
    p_chapter: chapterId,
    p_op: op,
    p_base: baseUpdatedAt,
    p_new: body,
  });
  if (error) throw regenFailure("finish_chapter_rewrite", error);
  const row = firstRow<{ outcome: "saved" | "kept_yours" | "lost"; updated_at: string | null }>(data);
  if (!row) throw new Error("finish_chapter_rewrite: no result");
  return { outcome: row.outcome, updatedAt: row.updated_at ?? null };
}

/**
 * Lets go of a chapter regeneration that did not finish, and refunds it,
 * but only if its lock was still held: a finished rewrite is never refunded.
 * Returns the credits given back.
 */
export async function failChapterRewrite(
  userId: string,
  chapterId: string,
  op: string,
  reason = "chapter_rewrite_failed",
): Promise<number> {
  const { data, error } = await admin().rpc("fail_chapter_rewrite", {
    p_user: userId,
    p_chapter: chapterId,
    p_op: op,
    p_reason: reason,
  });
  if (error) throw regenFailure("fail_chapter_rewrite", error);
  return Number(data ?? 0);
}

/**
 * "Switch back": swaps each chapter's text with its previous version (one
 * chapter, or every chapter that has one). -1 when the book is not ready or
 * a regeneration is in progress.
 */
export async function swapPreviousBodies(
  bookId: string,
  userId: string,
  chapterId: string | null = null,
  baseUpdatedAt: string | null = null,
): Promise<number> {
  const { data, error } = await admin().rpc("swap_previous_bodies", {
    p_book: bookId,
    p_user: userId,
    p_chapter: chapterId,
    p_base: baseUpdatedAt,
  });
  if (error) throw regenFailure("swap_previous_bodies", error);
  return Number(data ?? 0);
}

/**
 * A chapter regeneration whose function the platform killed leaves its lock
 * behind. Once expired, it is refunded here, exactly once (the database
 * clears the lock and refunds in one step). Called when the studio loads
 * and when the book is read. Never throws: before migration 0018 there is
 * nothing to settle.
 */
export async function settleExpiredRewrites(bookId: string, userId: string): Promise<number> {
  try {
    const { data, error } = await admin()
      .from("chapters")
      .select("id, rewrite_op, rewrite_started_at")
      .eq("book_id", bookId)
      .not("rewrite_started_at", "is", null)
      .lt("rewrite_started_at", new Date(Date.now() - REWRITE_LOCK_MS).toISOString());
    if (error) throw regenFailure("settle_expired_rewrites", error);
    let settled = 0;
    for (const row of (data ?? []) as { id: string; rewrite_op: string | null }[]) {
      if (!row.rewrite_op) continue;
      settled += await failChapterRewrite(userId, row.id, row.rewrite_op, "chapter_rewrite_failed");
    }
    return settled;
  } catch (error) {
    if (!(error instanceof RegenUnavailableError)) console.error("settle expired rewrites failed", error);
    return 0;
  }
}
