import "server-only";
import { randomUUID } from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import type { CoverCandidate } from "@/lib/cover-rules";

/** Private bucket. Objects are reached only through short-lived signed URLs. */
export const COVER_BUCKET = "covers";
const SIGNED_URL_SECONDS = 10 * 60;

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

/** Creates the bucket if migration 0010 has not been applied yet. Idempotent. */
async function ensureBucket() {
  const supabase = admin();
  const { data } = await supabase.storage.getBucket(COVER_BUCKET);
  if (data) return;
  const { error } = await supabase.storage.createBucket(COVER_BUCKET, { public: false });
  if (error && !/already exists/i.test(error.message)) throw new Error(error.message);
}

/** Stores one generated cover and returns its path inside the bucket. */
export async function uploadCoverArt(
  userId: string,
  bookId: string,
  bytes: Buffer,
  contentType: "image/jpeg" | "image/png" = "image/jpeg",
): Promise<string> {
  await ensureBucket();
  const path = `${userId}/${bookId}/${randomUUID()}.${contentType === "image/png" ? "png" : "jpg"}`;
  const { error } = await admin()
    .storage.from(COVER_BUCKET)
    .upload(path, bytes, { contentType, upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

/** A URL the browser can load for a few minutes, or null when there is no art. */
export async function signCoverArt(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await admin()
    .storage.from(COVER_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/** Same as signCoverArt for many covers, in one storage call; null where one fails. */
export async function signCoverArtMany(paths: string[]): Promise<(string | null)[]> {
  if (paths.length === 0) return [];
  const { data, error } = await admin()
    .storage.from(COVER_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_SECONDS);
  if (error || !data) return paths.map(() => null);
  const byPath = new Map(data.map((item) => [item.path, item.signedUrl]));
  return paths.map((path) => byPath.get(path) ?? null);
}

/** The raw bytes, for server-side rasterisation. */
export async function downloadCoverArt(path: string): Promise<Buffer | null> {
  const { data, error } = await admin().storage.from(COVER_BUCKET).download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

/* Storage lists one folder level at a time, a page of entries at a time,
   and removes at most a thousand paths per call. A book holds a few
   hundred files at most; the cap on listings only stops a runaway walk. */
const LIST_PAGE = 1000;
const REMOVE_BATCH = 1000;
const MAX_LISTINGS = 200;

/**
 * Every file under `folder` (which ends with "/"), sub-folders included.
 * Everything is listed before anything is removed: removing while paging
 * would shift the offsets and skip files.
 */
async function filesUnder(folder: string): Promise<string[]> {
  const files: string[] = [];
  const folders = [folder];
  let listings = 0;
  while (folders.length > 0) {
    const path = folders.pop() as string;
    for (let offset = 0; ; ) {
      if (++listings > MAX_LISTINGS) {
        console.error("storage walk stopped early", { folder, found: files.length });
        return files;
      }
      const { data, error } = await admin()
        .storage.from(COVER_BUCKET)
        .list(path, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(error.message);
      const items = data ?? [];
      for (const item of items) {
        if (!item.name || item.name.includes("/")) continue;
        // A folder entry has no id.
        if (item.id) files.push(`${path}${item.name}`);
        else folders.push(`${path}${item.name}/`);
      }
      if (items.length < LIST_PAGE) break;
      offset += items.length;
    }
  }
  return files;
}

async function removePaths(paths: string[]): Promise<void> {
  for (let start = 0; start < paths.length; start += REMOVE_BATCH) {
    const { error } = await admin()
      .storage.from(COVER_BUCKET)
      .remove(paths.slice(start, start + REMOVE_BATCH));
    if (error) throw new Error(error.message);
  }
}

/**
 * Deletes every file under one book's folder, `<user>/<book>/`: every cover
 * drawn for it (chosen or not, welcome cover included), its coloring pages
 * (`pages/`), and exports from before they moved to their own folder. For
 * the book's DELETE route, once the row is gone and nothing can point at
 * them again. Never throws: a file left behind is not worth failing a
 * deletion over.
 */
export async function removeBookFiles(userId: string, bookId: string): Promise<void> {
  /* Each must be one path segment, and the prefix ends with "/": it can
     then only ever be this book's folder, never the start of another's. */
  if (!userId || !bookId || userId.includes("/") || bookId.includes("/")) {
    console.error("book files cleanup skipped: bad folder", { userId, bookId });
    return;
  }
  try {
    await removePaths(await filesUnder(`${userId}/${bookId}/`));
  } catch (error) {
    console.error("book files cleanup failed", { book: bookId }, error);
  }
}

/**
 * Adds covers to a book without erasing one that another request added
 * meanwhile. The welcome cover, a run in another tab and each image of a run
 * all land here, sometimes at the same moment; a plain read-then-write lets
 * the slower writer wipe out the faster one's cover. The write only lands if
 * the row is still the one that was read (every write to a book moves
 * updated_at), and is tried again on a fresh read otherwise.
 *
 * A book with no chosen cover gets the first cover added. Returns null when
 * the book no longer exists, after removing the covers it was given: the
 * book was deleted while they were drawn, its folder was emptied then, and
 * nothing would ever remove these.
 */
export async function appendCoverCandidates(
  bookId: string,
  added: CoverCandidate[],
): Promise<{ candidates: CoverCandidate[]; chosen: string | null } | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: row, error } = await admin()
      .from("books")
      .select("cover_candidates, cover_url, updated_at")
      .eq("id", bookId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) {
      // Only files inside this book's own folder, `<user>/<book>/...`.
      const orphans = added
        .map((candidate) => candidate.path)
        .filter((path) => {
          const parts = path.split("/");
          return parts.length >= 3 && parts[1] === bookId;
        });
      await removePaths(orphans).catch((cleanupError) =>
        console.error("cover cleanup after delete failed", { book: bookId }, cleanupError),
      );
      return null;
    }

    const current = (row.cover_candidates as CoverCandidate[] | null) ?? [];
    const known = new Set(current.map((candidate) => candidate.path));
    const candidates = [...current, ...added.filter((candidate) => !known.has(candidate.path))];
    const chosen = (row.cover_url as string | null) ?? added[0]?.path ?? null;

    const { data: written, error: writeError } = await admin()
      .from("books")
      .update({ cover_candidates: candidates, cover_url: chosen, updated_at: new Date().toISOString() })
      .eq("id", bookId)
      .eq("updated_at", row.updated_at as string)
      .select("id");
    if (writeError) throw new Error(writeError.message);
    if ((written?.length ?? 0) > 0) return { candidates, chosen };

    // Someone wrote the book in between: read it again and retry.
    await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 200));
  }
  throw new Error("Could not record the cover: the book kept changing");
}

/* ---- Draws in progress ----
   A cover takes a minute or two to draw, and the request drawing it keeps
   going when the author leaves or reloads the page. Two things need to know
   a draw is under way: the studio, so it waits for those covers instead of
   showing "no cover" and selling a second run; and the welcome route, so two
   requests for the same book never both pay for the free cover.

   That needs a mark that is taken atomically, readable by any later request,
   and that clears itself if the function is killed before it can clear it.
   The rate limiter's table gives exactly that: bump_rate_limit locks the
   key, and a window of one call is a lease that expires on its own. The keys
   below are used by nothing else. */

/* The cover routes' maxDuration (300 s) plus a margin. */
const DRAW_LEASE_SECONDS = 330;

export const coverDrawKey = {
  welcome: (bookId: string) => `cover-draw:welcome:${bookId}`,
  run: (bookId: string, run: number) => `cover-draw:run:${bookId}:${run}`,
};

/**
 * Takes the mark for a draw. True: this request holds it. False: another
 * request already does. Null: the mark could not be read or written, and the
 * caller carries on as if marks did not exist.
 */
export async function claimCoverDraw(key: string): Promise<boolean | null> {
  try {
    const { data, error } = await admin().rpc("bump_rate_limit", {
      p_key: key,
      p_limit: 1,
      p_window_seconds: DRAW_LEASE_SECONDS,
    });
    if (error) throw new Error(error.message);
    const row = (Array.isArray(data) ? data[0] : data) as { allowed?: unknown } | null;
    return typeof row?.allowed === "boolean" ? row.allowed : null;
  } catch (error) {
    console.error("cover draw mark failed", error);
    return null;
  }
}

/** Clears a mark taken with claimCoverDraw, so the next request may draw. */
export async function releaseCoverDraw(key: string): Promise<void> {
  try {
    const { error } = await admin().from("api_rate_limits").delete().eq("key", key);
    if (error) throw new Error(error.message);
  } catch (error) {
    // Not fatal: the mark expires on its own.
    console.error("cover draw release failed", error);
  }
}

/**
 * Whether the welcome cover, or a run, is still being drawn. A run's mark is
 * taken just before the run is counted (see the generate route), so the next
 * run's mark is checked as well as the latest one's.
 */
export async function coverDrawsInProgress(
  bookId: string,
  runs: number,
): Promise<{ welcome: boolean; run: boolean }> {
  const welcomeKey = coverDrawKey.welcome(bookId);
  const runKeys = [...(runs > 0 ? [coverDrawKey.run(bookId, runs)] : []), coverDrawKey.run(bookId, runs + 1)];
  try {
    const { data, error } = await admin()
      .from("api_rate_limits")
      .select("key, window_start")
      .in("key", [welcomeKey, ...runKeys]);
    if (error) throw new Error(error.message);
    const now = Date.now();
    const live = new Set(
      ((data ?? []) as { key: string; window_start: string }[])
        .filter((row) => Date.parse(row.window_start) + DRAW_LEASE_SECONDS * 1000 > now)
        .map((row) => row.key),
    );
    return { welcome: live.has(welcomeKey), run: runKeys.some((key) => live.has(key)) };
  } catch (error) {
    // Unknown is shown as "nothing drawing": the page still works as before.
    console.error("cover draw check failed", error);
    return { welcome: false, run: false };
  }
}

export const TIMED_OUT = Symbol("timed out");

/**
 * Waits for `work`, but no longer than `ms`. The image model's client retries
 * on its own for up to ten minutes, far past the function's limit; a run
 * killed there never records the covers it already drew nor refunds the
 * credits. Stopping to wait in time keeps both inside the request.
 */
export async function untilDeadline<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), Math.max(0, ms));
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
