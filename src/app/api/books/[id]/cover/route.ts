import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getBookForUser } from "@/lib/books";
import { coverDrawsInProgress, signCoverArtMany } from "@/lib/covers";

type Params = { params: Promise<{ id: string }> };

/**
 * GET → { candidates, chosen, runs, drawing: { welcome, run } }
 *
 * The book's covers as they are now, and whether a draw is still under way.
 * The Cover tab asks this every few seconds while something is drawing:
 * a run or a welcome cover started before the page was opened (or before it
 * was reloaded) lands without the page ever hearing back from it.
 */
export async function GET(_request: Request, { params }: Params) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const candidates = book.cover_candidates ?? [];
  const runs = book.cover_runs ?? 0;
  const [urls, drawing] = await Promise.all([
    signCoverArtMany(candidates.map((candidate) => candidate.path)),
    coverDrawsInProgress(book.id, runs),
  ]);

  return NextResponse.json({
    candidates: candidates.map((candidate, i) => ({ ...candidate, url: urls[i] })),
    chosen: book.cover_url ?? null,
    runs,
    drawing,
  });
}
