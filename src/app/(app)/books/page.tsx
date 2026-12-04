import type { Metadata } from "next";
import Link from "next/link";
import { BookCardActions, type DeleteNote } from "@/components/app/book-card-actions";
import { ResumeStalledBooks } from "@/components/app/resume-stalled-books";
import { UpgradePanel } from "@/components/app/upgrade-panel";
import { Lock, Plus } from "lucide-react";
import { getCurrentProfile } from "@/lib/auth/session";
import { listBooksForUser, listedStatus, writingStalled, type BookRow } from "@/lib/books";
import { getFormat } from "@/lib/generation/prompts";
import { UpgradeTrigger } from "@/components/app/upgrade-dialog";

export const metadata: Metadata = {
  title: "My eBooks",
  robots: { index: false, follow: false },
};

/* What deleting this book does not give back, said in the confirmation.
   The DELETE route refunds a paid book only when nothing was made: a
   finished book, a coloring book past "draft" (its first drawn page) or a
   book with a cover surely was; for the others the sentence says when the
   credits come back. Same rule on the dashboard and in the studio. */
function deleteNoteFor(book: BookRow, freeBookSpent: boolean): DeleteNote | undefined {
  if (!book.credit_op) return freeBookSpent ? "free-book" : undefined;
  if ((book.credits_charged ?? 0) <= 0) return undefined;
  const hasCover = (book.cover_candidates ?? []).length > 0 || Boolean(book.cover_url);
  // A book being regenerated was finished before: its credits were surely used.
  const made =
    book.format_slug === "coloring-book" ? book.status !== "draft" : book.status === "ready" || Boolean(book.regen_op);
  return made || hasCover ? "credits-spent" : "credits-if-made";
}

const statusLabel: Record<string, string> = {
  draft: "Draft",
  outlining: "Outlining",
  writing: "Writing",
  ready: "Ready",
  failed: "Failed",
};

export default async function BooksPage() {
  const profile = await getCurrentProfile();
  if (!profile) return null;

  const books = await listBooksForUser(profile.id);
  /* A free account whose one free book is used (written, or deleted) cannot
     start another: the "new book" doors lead to Pro instead. */
  const freeBookSpent = profile.billing.plan === "free" && profile.billing.freeBookUsed;

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      {/* A book whose background writing broke off goes on from here. */}
      <ResumeStalledBooks bookIds={books.filter((book) => writingStalled(book)).map((book) => book.id)} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">
            My eBooks
          </h1>
          <p className="mt-2 text-muted-foreground">
            All drafts and finished books in one place.
          </p>
        </div>
        {freeBookSpent ? (
          <UpgradeTrigger
            className="inline-flex items-center gap-2 rounded-full border-2 border-foreground bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary shadow-sm"
          >
            <Lock className="size-4" aria-hidden="true" />
            Get Pro for your next book
          </UpgradeTrigger>
        ) : (
          <Link
            href="/create"
            className="inline-flex items-center gap-2 rounded-full border-2 border-foreground bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary shadow-sm"
          >
            <Plus className="size-4" aria-hidden="true" />
            New ebook
          </Link>
        )}
      </div>

      {books.length === 0 && freeBookSpent ? (
        <UpgradePanel
          title="Your next book"
          body="You have used your free book. Pro opens the next books, paid in credits, with every export."
        />
      ) : books.length === 0 ? (
        <Link
          href="/create"
          className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-foreground/30 bg-background p-10 text-center"
        >
          <p className="font-display text-lg font-semibold">No books yet</p>
          <p className="text-sm text-muted-foreground">
            Create your first lead magnet in a few minutes.
          </p>
        </Link>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {books.map((book) => {
            const format = getFormat(book.format_slug);
            const cardClass =
              "flex h-full flex-col rounded-2xl border-2 border-border bg-background p-5 pb-12 transition-all hover:border-foreground hover:shadow-sm";
            const cardTitle = book.title ?? "Untitled draft";
            // Between two slices of background writing the book is "writing", not a draft.
            const shown = listedStatus(book);
            const card = (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {format?.name ?? book.format_slug}
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      book.regen_op
                        ? "border-primary/40 bg-primary-soft text-primary-strong"
                        : shown === "ready"
                        ? "border-foreground bg-primary/20"
                        : shown === "failed"
                          ? "border-destructive/40 bg-destructive/10 text-destructive"
                          : "border-border bg-muted"
                    }`}
                  >
                    {book.regen_op ? "Regenerating" : (statusLabel[shown] ?? shown)}
                  </span>
                </div>
                <h2 className="mt-3 font-display text-lg font-bold line-clamp-2">
                  {book.title ?? "Untitled draft"}
                </h2>
                <p className="mt-2 flex-1 line-clamp-3 text-sm text-muted-foreground">
                  {book.subtitle ?? book.idea}
                </p>
                <p className="mt-4 text-xs text-muted-foreground">
                  Updated {new Date(book.updated_at).toLocaleDateString()}
                </p>
              </>
            );

            return (
              <BookCardActions
                key={book.id}
                bookId={book.id}
                title={cardTitle}
                note={deleteNoteFor(book, freeBookSpent)}
                /* Opens on its writing page (the last link below), which has Stop. */
                stoppable={book.format_slug !== "coloring-book" && book.status !== "ready" && !book.regen_op}
              >
                {book.format_slug === "coloring-book" ? (
                  /* A coloring book lives in its own studio from the first
                     draft: its plan is the work, long before it is "ready". */
                  <Link href={`/coloring/${book.id}`} className={cardClass}>
                    {card}
                  </Link>
                ) : book.status === "ready" || book.regen_op ? (
                  <Link href={`/studio/${book.id}`} className={cardClass}>
                    {card}
                  </Link>
                ) : (
                  /* Picks the same book up where it stopped, never a new one. */
                  <Link href={`/create?resume=${book.id}`} className={cardClass}>
                    {card}
                  </Link>
                )}
              </BookCardActions>
            );
          })}
        </div>
      )}
    </div>
  );
}
