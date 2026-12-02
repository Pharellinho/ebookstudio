import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { StudioReader } from "@/components/app/studio-reader";
import type { DeleteNote } from "@/components/app/book-card-actions";
import { getCurrentProfile } from "@/lib/auth/session";
import {
  getBookForUser,
  listChapters,
  rewriteLocked,
  settleExpiredRewrites,
  type BookRow,
} from "@/lib/books";
import { CHAPTER_REWRITE_CREDITS, creditsForRegeneration } from "@/lib/billing/plans";
import { resolveTheme } from "@/lib/book-design";
import { coverDrawsInProgress, signCoverArt } from "@/lib/covers";

export const metadata: Metadata = {
  title: "Studio",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/studio/[id]">;

/* What deleting this book does not give back, said in the confirmation.
   The DELETE route refunds a paid book only when nothing was made: a
   finished book, a coloring book past "draft" (its first drawn page) or a
   book with a cover surely was; for the others the sentence says when the
   credits come back. Same rule on the dashboard and on My eBooks. */
function deleteNoteFor(book: BookRow, freeBookSpent: boolean): DeleteNote | undefined {
  if (!book.credit_op) return freeBookSpent ? "free-book" : undefined;
  if ((book.credits_charged ?? 0) <= 0) return undefined;
  const hasCover = (book.cover_candidates ?? []).length > 0 || Boolean(book.cover_url);
  // A book being regenerated was finished before: its credits were surely used.
  const made =
    book.format_slug === "coloring-book" ? book.status !== "draft" : book.status === "ready" || Boolean(book.regen_op);
  return made || hasCover ? "credits-spent" : "credits-if-made";
}

export default async function StudioPage({ params }: Props) {
  const { userId } = await auth();
  if (!userId) redirect("/login");

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) notFound();

  /* A chapter regeneration the platform killed is refunded once its lock
     has expired, before the chapters are read. */
  await settleExpiredRewrites(book.id, userId);

  /* A welcome cover or a run still drawing on the server (the author left
     the create page early, or reloaded mid-run): the Cover tab waits for it. */
  const [chapters, profile, drawing] = await Promise.all([
    listChapters(book.id),
    getCurrentProfile(),
    coverDrawsInProgress(book.id, book.cover_runs ?? 0),
  ]);
  const { design, themes, theme } = resolveTheme(book.format_slug, book.theme, book.id);
  const freePlan = (profile?.billing.plan ?? "free") === "free";
  /* Paid regeneration. Unavailable (no buttons) before migration 0018: the
     column is then absent from the row. */
  const regenAvailable = "regen_op" in book;
  const bookCost = creditsForRegeneration(book.format_slug);
  const regen =
    regenAvailable && bookCost !== null
      ? {
          bookCost,
          chapterCost: CHAPTER_REWRITE_CREDITS,
          inProgress: Boolean(book.regen_op),
          started: book.regen_started === true,
          failed: Boolean(book.regen_op) && book.status === "failed",
          rewritten: book.regen_op ? chapters.filter((chapter) => chapter.status === "ready").length : 0,
          total: chapters.length,
        }
      : null;
  const coverCandidates = await Promise.all(
    (book.cover_candidates ?? []).map(async (candidate) => ({
      ...candidate,
      url: await signCoverArt(candidate.path),
    })),
  );

  /* Changes whenever the book or any chapter is saved: a refreshed page with
     newer data remounts the reader instead of keeping the stale copy. */
  const version = [book.updated_at, ...chapters.map((chapter) => chapter.updated_at)]
    .sort()
    .at(-1);

  return (
    <StudioReader
      key={version}
      bookId={book.id}
      title={book.title ?? "Untitled book"}
      subtitle={book.subtitle}
      idea={book.idea}
      status={book.status}
      design={design}
      themes={themes}
      initialThemeId={theme.id}
      cover={{
        candidates: coverCandidates,
        chosen: book.cover_url ?? null,
        runs: book.cover_runs ?? 0,
        author: book.cover_author ?? "",
        drawing,
      }}
      chapters={chapters.map((chapter) => ({
        id: chapter.id,
        position: chapter.position,
        title: chapter.title,
        body: chapter.body,
        // The version the editor's saves build on; see the chapter PATCH route.
        updatedAt: chapter.updated_at,
        // Listed one by one: the earlier versions themselves never leave the server.
        hasPrevious: Boolean(chapter.previous_body),
        rewriting: rewriteLocked(chapter),
      }))}
      freePlan={freePlan}
      balance={profile?.billing.creditsBalance ?? 0}
      regen={regen}
      deleteNote={deleteNoteFor(book, freePlan && profile?.billing.freeBookUsed === true)}
    />
  );
}
