import "server-only";
import { randomUUID } from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { COVER_BUCKET } from "@/lib/covers";

/* A finished export is handed over as a short-lived signed link rather than
   in the response body: a Vercel function answer is capped at 4.5 MB, and a
   book pack (cover, EPUBs, PDFs, DOCX) is well past that. The browser then
   downloads straight from storage. */
export const DOWNLOAD_SECONDS = 15 * 60;

/* Storage holds an export only as long as its link: once the link is dead
   the file is dead weight (a pack runs to tens of MB, and the bucket also
   holds every cover and coloring page). A little slack past expiry so a
   download that started at the last second is not cut short. */
const KEEP_EXPORT_MS = (DOWNLOAD_SECONDS + 5 * 60) * 1000;

/* Every export, of every user, sits flat in this one folder, named after
   its book: one listing then sees them all, so any export run can clear
   every expired one (there is no scheduler), a deleted book's included.
   Exports made before this layout sit in `<user>/<book>/exports/`, which
   `removeBookExports` still clears. */
const EXPORTS = "exports";
const LIST_PAGE = 1000;

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

/** Every file name in the exports folder that belongs to this book. */
async function bookExportPaths(supabase: ReturnType<typeof admin>, bookId: string): Promise<string[]> {
  const prefix = `${bookId}--`;
  const { data, error } = await supabase.storage.from(COVER_BUCKET).list(EXPORTS, { limit: LIST_PAGE, search: prefix });
  if (error) throw new Error(error.message);
  return (data ?? []).filter((item) => item.id && item.name.startsWith(prefix)).map((item) => `${EXPORTS}/${item.name}`);
}

export async function deliverExport(input: {
  userId: string;
  bookId: string;
  file: Buffer;
  name: string;
  mime: string;
}): Promise<string> {
  const supabase = admin();

  // Only the latest export of a book is kept; older ones are dead weight.
  const previous = await bookExportPaths(supabase, input.bookId).catch(() => []);
  if (previous.length) await supabase.storage.from(COVER_BUCKET).remove(previous);

  const extension = input.name.includes(".") ? input.name.slice(input.name.lastIndexOf(".")) : "";
  const path = `${EXPORTS}/${input.bookId}--${randomUUID()}${extension}`;
  const { error } = await supabase.storage
    .from(COVER_BUCKET)
    .upload(path, input.file, { contentType: input.mime, upsert: false });
  if (error) throw new Error(error.message);

  const { data, error: signError } = await supabase.storage
    .from(COVER_BUCKET)
    .createSignedUrl(path, DOWNLOAD_SECONDS, { download: input.name });
  if (signError || !data?.signedUrl) throw new Error(signError?.message ?? "sign_failed");
  return data.signedUrl;
}

/**
 * Deletes every export of one book. For the book's DELETE route: once the
 * row is gone nothing can reach these files again. The sweep would take
 * them within minutes anyway; this is just sooner. Never throws; a file
 * left behind is not worth failing a deletion over.
 */
export async function removeBookExports(userId: string, bookId: string): Promise<void> {
  try {
    const supabase = admin();
    const legacy = `${userId}/${bookId}/exports`;
    const [current, { data: old }] = await Promise.all([
      bookExportPaths(supabase, bookId),
      supabase.storage.from(COVER_BUCKET).list(legacy, { limit: LIST_PAGE }),
    ]);
    const paths = [...current, ...(old ?? []).filter((item) => item.id).map((item) => `${legacy}/${item.name}`)];
    if (paths.length) await supabase.storage.from(COVER_BUCKET).remove(paths);
  } catch (error) {
    console.error("export cleanup failed", error);
  }
}

/**
 * Deletes every export whose download link has expired, whoever made it.
 * Run after each export run: with no scheduler, that is the moment the
 * folder is looked at, so at any time it holds only what was made in the
 * last few minutes before the latest export, never a pile. One listing per
 * thousand files. Never throws.
 */
export async function sweepExpiredExports(): Promise<void> {
  try {
    const supabase = admin();
    const cutoff = Date.now() - KEEP_EXPORT_MS;
    /* Files still live stay in the listing, so the next page starts after them. */
    let kept = 0;
    for (let page = 0; page < 20; page += 1) {
      const { data, error } = await supabase.storage
        .from(COVER_BUCKET)
        .list(EXPORTS, { limit: LIST_PAGE, offset: kept, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(error.message);
      const items = data ?? [];
      const expired = items
        .filter((item) => item.id && item.created_at && new Date(item.created_at).getTime() < cutoff)
        .map((item) => `${EXPORTS}/${item.name}`);
      if (expired.length) {
        const { error: removeError } = await supabase.storage.from(COVER_BUCKET).remove(expired);
        if (removeError) throw new Error(removeError.message);
      }
      kept += items.length - expired.length;
      if (items.length < LIST_PAGE) break;
    }
  } catch (error) {
    console.error("export sweep failed", error);
  }
}
