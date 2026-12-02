import "server-only";
import { randomUUID } from "crypto";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { COVER_BUCKET } from "@/lib/covers";

/**
 * Reads and writes for the pages of a coloring book (migration 0013).
 * Pictures live in the private covers bucket, under <user>/<book>/pages/,
 * and are reached through signed URLs like the covers.
 */

export type ColoringPageRow = {
  id: string;
  book_id: string;
  position: number;
  scene: string;
  detail: string;
  status: "pending" | "drawing" | "ready" | "failed";
  image_path: string | null;
  redraws: number;
  stale: boolean;
  created_at: string;
  updated_at: string;
};

/** How many times one page may be drawn again. */
export const PAGE_REDRAW_CAP = 3;

function admin() {
  const supabase = getSupabaseAdmin();
  if (!supabase) throw new Error("Supabase is not configured");
  return supabase;
}

function missingTable(message: string) {
  return /coloring_pages/i.test(message) && /not exist|schema cache|relation/i.test(message);
}

/** The draw route's maxDuration (300 s) plus a margin. */
const DRAWING_ABANDONED_MS = 6 * 60 * 1000;

/**
 * A page left "drawing" by a request that died (timeout, crash, deploy)
 * would spin for good: nothing in the studio asks for a page the server
 * says is being drawn. Past the draw route's own time limit nobody is
 * drawing it any more, so it is handed back as failed (or as ready, when a
 * redraw died and the earlier picture is still there), and the queue and
 * the "Resume drawing" button pick it up again. The write is conditional,
 * so a page claimed again in the meantime is left alone.
 */
async function settleAbandoned(rows: ColoringPageRow[]): Promise<ColoringPageRow[]> {
  const cutoff = Date.now() - DRAWING_ABANDONED_MS;
  const dead = new Set(
    rows.filter((row) => row.status === "drawing" && Date.parse(row.updated_at) < cutoff).map((row) => row.id),
  );
  if (dead.size === 0) return rows;
  const before = new Date(cutoff).toISOString();
  const settled = rows.map((row) =>
    dead.has(row.id) ? { ...row, status: row.image_path ? ("ready" as const) : ("failed" as const) } : row,
  );
  await Promise.all(
    settled
      .filter((row) => dead.has(row.id))
      .map(async (row) => {
        const { error } = await admin()
          .from("coloring_pages")
          .update({ status: row.status, updated_at: new Date().toISOString() })
          .eq("id", row.id)
          .eq("status", "drawing")
          .lt("updated_at", before);
        // Best effort: claimPage takes an abandoned row back on its own.
        if (error) console.error("coloring page settle failed", error.message);
      }),
  );
  return settled;
}

export async function listPages(bookId: string): Promise<ColoringPageRow[]> {
  const { data, error } = await admin()
    .from("coloring_pages")
    .select("*")
    .eq("book_id", bookId)
    .order("position", { ascending: true });
  if (error) {
    if (missingTable(error.message)) throw new Error("pages_table_missing");
    throw new Error(error.message);
  }
  return settleAbandoned((data ?? []) as ColoringPageRow[]);
}

type PlanLine = { scene: string; detail: string };

/** How much two lines share at their start and end: a retouched line keeps most of both. */
function likeness(a: PlanLine, b: PlanLine): number {
  const x = `${a.scene}\n${a.detail}`;
  const y = `${b.scene}\n${b.detail}`;
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start += 1;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end += 1;
  return start + end;
}

/**
 * Between two lines that kept their text: the rows and lines left over.
 * The shorter side is paired in full, in order, with the most alike items
 * of the longer side, so page 3 removed and page 4 retouched in the same
 * save keep page 4's own picture, not page 3's.
 */
function pairGap(gapRows: ColoringPageRow[], gapLines: number[], lines: PlanLine[]) {
  const rowsLonger = gapRows.length >= gapLines.length;
  const long = rowsLonger ? gapRows.length : gapLines.length;
  const short = rowsLonger ? gapLines.length : gapRows.length;
  const score = (x: number, y: number) =>
    rowsLonger ? likeness(gapRows[x], lines[gapLines[y]]) : likeness(gapRows[y], lines[gapLines[x]]);
  // best[x][y]: the best total for long[x..] and short[y..], every short item paired.
  const best = Array.from({ length: long + 1 }, () => new Array<number>(short + 1).fill(0));
  for (let x = long - 1; x >= 0; x -= 1) {
    for (let y = short - 1; y >= 0; y -= 1) {
      const take = score(x, y) + best[x + 1][y + 1];
      best[x][y] = long - x > short - y ? Math.max(take, best[x + 1][y]) : take;
    }
  }
  const pairs: { row: ColoringPageRow; position: number }[] = [];
  const pairedLong = new Set<number>();
  for (let x = 0, y = 0; y < short; x += 1) {
    const skip = long - x > short - y && best[x + 1][y] > score(x, y) + best[x + 1][y + 1];
    if (skip) continue;
    pairedLong.add(x);
    pairs.push(rowsLonger ? { row: gapRows[x], position: gapLines[y] } : { row: gapRows[y], position: gapLines[x] });
    y += 1;
  }
  const unpaired = (index: number) => !pairedLong.has(index);
  return {
    pairs,
    removed: rowsLonger ? gapRows.filter((_, index) => unpaired(index)) : [],
    added: rowsLonger ? [] : gapLines.filter((_, index) => unpaired(index)),
  };
}

/**
 * Which existing row each line of the new plan belongs to. Rows are matched
 * on their text, in order (a longest common subsequence), never on their
 * position alone: removing page 3 used to hand every later row the text of
 * the next scene, mark all of them changed and delete the last picture.
 * Between two matched lines, the rows and lines left over are paired (an
 * edited line keeps its row and its picture, marked changed); extra rows
 * are removed and extra lines get a new row.
 */
function alignRows(rows: ColoringPageRow[], lines: PlanLine[]) {
  const n = rows.length;
  const m = lines.length;
  const same = (i: number, j: number) => rows[i].scene === lines[j].scene && rows[i].detail === lines[j].detail;
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = same(i, j) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const pairs: { row: ColoringPageRow; position: number }[] = [];
  const removed: ColoringPageRow[] = [];
  const added: number[] = [];
  let gapRows: ColoringPageRow[] = [];
  let gapLines: number[] = [];
  const closeGap = () => {
    const gap = pairGap(gapRows, gapLines, lines);
    pairs.push(...gap.pairs);
    removed.push(...gap.removed);
    added.push(...gap.added);
    gapRows = [];
    gapLines = [];
  };

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (same(i, j)) {
      closeGap();
      pairs.push({ row: rows[i], position: j });
      i += 1;
      j += 1;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      gapRows.push(rows[i]);
      i += 1;
    } else {
      gapLines.push(j);
      j += 1;
    }
  }
  while (i < n) gapRows.push(rows[i++]);
  while (j < m) gapLines.push(j++);
  closeGap();
  return { pairs, removed, added };
}

/**
 * Makes the rows match the plan: one per scene, in order. A row follows
 * its own line when lines are removed or added around it, picture and
 * redraws included. A page whose line changed after it was drawn keeps its
 * picture but is marked stale; rows whose line is gone are dropped.
 */
export async function syncPages(bookId: string, scenes: PlanLine[]): Promise<ColoringPageRow[]> {
  const existing = await listPages(bookId);
  const { pairs, removed, added } = alignRows(existing, scenes);
  const supabase = admin();

  /* A removed row's picture stays in storage on purpose: anyPageDrawn reads
     it there, so removing drawn pages never turns a book back into one
     that "made nothing" and earns a refund. */
  if (removed.length > 0) {
    const { error } = await supabase
      .from("coloring_pages")
      .delete()
      .in("id", removed.map((row) => row.id));
    if (error) throw new Error(error.message);
  }

  /* (book_id, position) is unique, so rows move one at a time into a free
     place: the pairing keeps the rows' order, which makes the ones moving
     up the list safe to move first to last, and the ones moving down last
     to first. A sync cut short leaves no duplicate; the next one finishes
     the job from the text. */
  const moving = (pair: { row: ColoringPageRow; position: number }) => pair.position !== pair.row.position;
  const ordered = [
    ...pairs.filter((pair) => pair.position < pair.row.position).sort((a, b) => a.position - b.position),
    ...pairs.filter((pair) => pair.position > pair.row.position).sort((a, b) => b.position - a.position),
    ...pairs.filter((pair) => !moving(pair)),
  ];
  for (const { row, position } of ordered) {
    const { scene, detail } = scenes[position];
    const changed = row.scene !== scene || row.detail !== detail;
    if (!changed && position === row.position) continue;
    const patch: Record<string, unknown> = { position };
    if (changed) {
      patch.scene = scene;
      patch.detail = detail;
      // A page mid-drawing is about to have a picture of the old text.
      patch.stale = row.image_path != null || row.status === "drawing";
      /* updated_at is also when a drawing started (see claimPage): an edit
         must not push back the moment a dead drawing is let go. */
      if (row.status !== "drawing") patch.updated_at = new Date().toISOString();
    }
    const { error } = await supabase.from("coloring_pages").update(patch).eq("id", row.id);
    if (error) throw new Error(error.message);
  }

  if (added.length > 0) {
    const { error } = await supabase.from("coloring_pages").insert(
      added.map((position) => ({
        book_id: bookId,
        position,
        scene: scenes[position].scene,
        detail: scenes[position].detail,
        status: "pending",
      })),
    );
    if (error) throw new Error(error.message);
  }

  return listPages(bookId);
}

export async function getPage(bookId: string, position: number): Promise<ColoringPageRow | null> {
  const { data, error } = await admin()
    .from("coloring_pages")
    .select("*")
    .eq("book_id", bookId)
    .eq("position", position)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? (await settleAbandoned([data as ColoringPageRow]))[0] : null;
}

/** One page by its id, within its book: a row keeps its id when the plan moves it. */
export async function getPageById(bookId: string, id: string): Promise<ColoringPageRow | null> {
  const { data, error } = await admin()
    .from("coloring_pages")
    .select("*")
    .eq("book_id", bookId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? (await settleAbandoned([data as ColoringPageRow]))[0] : null;
}

export async function updatePage(
  id: string,
  patch: Partial<Pick<ColoringPageRow, "status" | "image_path" | "redraws" | "stale">>,
): Promise<void> {
  const { error } = await admin()
    .from("coloring_pages")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * Claims a page for drawing: pending, failed or ready (a redraw) becomes
 * "drawing", but only if nobody else did it first. False when the page is
 * already being drawn.
 */
export async function claimPage(id: string, fromStatuses: ColoringPageRow["status"][]): Promise<boolean> {
  /* A page left "drawing" by a request that died (timeout, crash, deploy)
     would be locked for good. Past the draw route's own time limit, nobody
     is drawing it any more: it can be claimed again. */
  const abandonedBefore = new Date(Date.now() - DRAWING_ABANDONED_MS).toISOString();
  const { data, error } = await admin()
    .from("coloring_pages")
    .update({ status: "drawing", updated_at: new Date().toISOString() })
    .eq("id", id)
    .or(`status.in.(${fromStatuses.join(",")}),and(status.eq.drawing,updated_at.lt.${abandonedBefore})`)
    .select("id");
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/**
 * Whether this book ever cost a picture: a page drawn, or one being drawn
 * right now (a paid call in flight). For the refund on delete, which must
 * not hand back credits for pictures the author already has.
 *
 * The rows alone cannot say it: removing a line from the plan deletes its
 * row, picture included, so a book whose drawn pages were all removed
 * would look untouched and earn a full refund, as often as the author
 * likes. Every picture is also stored under <user>/<book>/pages/, and
 * nothing deletes it there while the book exists (not a redraw, not a
 * plan edit), so that folder remembers what the rows forget. Deleting the
 * book removes the folder, after this check has run.
 */
export async function anyPageDrawn(userId: string, bookId: string): Promise<boolean> {
  const { data, error } = await admin()
    .from("coloring_pages")
    .select("image_path, status, updated_at")
    .eq("book_id", bookId);
  if (error && !missingTable(error.message)) throw new Error(error.message);
  const abandonedBefore = Date.now() - DRAWING_ABANDONED_MS;
  const rows = (data ?? []) as Pick<ColoringPageRow, "image_path" | "status" | "updated_at">[];
  if (
    rows.some(
      (row) => row.image_path || (row.status === "drawing" && Date.parse(row.updated_at) >= abandonedBefore),
    )
  ) {
    return true;
  }

  const { data: files, error: listError } = await admin()
    .storage.from(COVER_BUCKET)
    .list(`${userId}/${bookId}/pages`, { limit: 10 });
  if (listError) throw new Error(listError.message);
  // Files only: a folder entry has no id, and a placeholder is not a picture.
  return (files ?? []).some((file) => file.id && !file.name.startsWith("."));
}

export async function allPagesReady(bookId: string): Promise<boolean> {
  const pages = await listPages(bookId);
  return pages.length > 0 && pages.every((page) => page.status === "ready");
}

/** Stores one drawn page and returns its path inside the bucket. */
export async function uploadPageArt(userId: string, bookId: string, png: Buffer): Promise<string> {
  const path = `${userId}/${bookId}/pages/${randomUUID()}.png`;
  const { error } = await admin()
    .storage.from(COVER_BUCKET)
    .upload(path, png, { contentType: "image/png", upsert: false });
  if (error) throw new Error(error.message);
  return path;
}
