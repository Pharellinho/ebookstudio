import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { StudioReader } from "@/components/app/studio-reader";
import { getCurrentProfile } from "@/lib/auth/session";
import { getBookForUser, listChapters } from "@/lib/books";
import { resolveTheme } from "@/lib/book-design";
import { coverDrawsInProgress, signCoverArt } from "@/lib/covers";

export const metadata: Metadata = {
  title: "Studio",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/studio/[id]">;

export default async function StudioPage({ params }: Props) {
  const { userId } = await auth();
  if (!userId) redirect("/login");

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) notFound();

  /* A welcome cover or a run still drawing on the server (the author left
     the create page early, or reloaded mid-run): the Cover tab waits for it. */
  const [chapters, profile, drawing] = await Promise.all([
    listChapters(book.id),
    getCurrentProfile(),
    coverDrawsInProgress(book.id, book.cover_runs ?? 0),
  ]);
  const { design, themes, theme } = resolveTheme(book.format_slug, book.theme, book.id);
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
      }))}
      freePlan={(profile?.billing.plan ?? "free") === "free"}
    />
  );
}
