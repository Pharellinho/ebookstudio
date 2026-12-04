import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { randomUUID } from "crypto";
import { ArrowRight } from "lucide-react";
import { ScribeFlow, type ResumeBook } from "@/components/app/scribe-flow";
import { UpgradePanel } from "@/components/app/upgrade-panel";
import { ResumeStalledBooks } from "@/components/app/resume-stalled-books";
import { getCurrentProfile } from "@/lib/auth/session";
import {
  getBookForUser,
  isRunStale,
  isStopMark,
  listBooksForUser,
  listChapters,
  listedStatus,
  runIsLive,
  writingStalled,
  writingWanted,
} from "@/lib/books";
import { signCoverArt } from "@/lib/covers";
import { getFormat } from "@/lib/generation/prompts";

export const metadata: Metadata = {
  title: "Create ebook",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/create">;

/* An unfinished book, ready to pick up where it stopped: the outline and the
   chapters already written come from the database, so nothing is planned or
   paid for twice. Only the book id travels in the URL, never the idea. */
async function loadResumeBook(bookId: string, userId: string): Promise<ResumeBook | null> {
  const book = await getBookForUser(bookId, userId).catch(() => null);
  if (!book || book.format_slug === "coloring-book") return null;
  const chapters = await listChapters(book.id);
  const outline = book.outline?.chapters ?? [];
  if (outline.length === 0 && chapters.length === 0) return null;
  /* Still being written somewhere (another tab, the server's continuation,
     or a run finishing the chapter it started): the page must not call that
     "paused". */
  const running = runIsLive(book, chapters);
  /* A book that already has a cover (the welcome one, or one from the
     studio) shows it, and never asks for another welcome cover. */
  const candidates = book.cover_candidates ?? [];
  /* A whole-book regeneration in progress (paid, armed in the studio): the
     same writing screen, with its own words and its own way out. */
  const regenerating = Boolean(book.regen_op);
  const coverPath =
    book.cover_url ??
    candidates.find((candidate) => candidate.welcome)?.path ??
    candidates[candidates.length - 1]?.path ??
    null;
  return {
    id: book.id,
    status: book.status,
    running,
    /* Nobody is writing it and it should go on by itself (a hand-over
       nobody picked up, a run that died, a book never started): the page
       picks it up as soon as it opens. */
    continuing: !running && writingWanted(book, chapters),
    // Why the last run failed, so a returning author sees the reason.
    failure: book.status === "failed" ? book.error : null,
    regenerating,
    // A regenerated book keeps its cover: never a welcome cover.
    hasCover: regenerating || Boolean(coverPath),
    coverUrl: coverPath ? await signCoverArt(coverPath).catch(() => null) : null,
    idea: book.idea,
    formatSlug: book.format_slug,
    formatName: getFormat(book.format_slug)?.name ?? book.format_slug,
    title: book.title ?? book.outline?.title ?? "",
    subtitle: book.subtitle ?? book.outline?.subtitle ?? "",
    outline: outline.map((chapter) => ({ title: chapter.title, summary: chapter.summary })),
    chapters: chapters.map((chapter) => ({
      position: chapter.position,
      title: chapter.title,
      body: chapter.status === "ready" ? chapter.body : "",
      /* Finished, even if the author has emptied it since: Scribe never
         writes a finished chapter again. */
      done: chapter.status === "ready",
    })),
  };
}

export default async function CreatePage({ searchParams }: Props) {
  /* The name on the account is the first guess for the name on the cover;
     the author can change it before the book is built. */
  const profile = await getCurrentProfile();
  const { resume, start } = await searchParams;

  /* The flow's state (step, book id, chapters) lives in the client and is
     set once, when it mounts. Next keeps the page mounted between /create
     and /create?resume=…, so without a key "Create ebook" in the sidebar
     reopened the last book instead of a blank idea box. A resumed book is
     keyed by its id; a new book gets a fresh key on every visit. */
  if (profile && typeof resume === "string" && resume) {
    const book = await loadResumeBook(resume, profile.id);
    if (book?.status === "ready") redirect(`/studio/${book.id}`);
    if (book) {
      /* Finishing a book the user already has is never "a new book": the
         free plan's one-book limit does not apply here. */
      return (
        <div className="space-y-4">
          <ScribeFlow
            key={`resume:${book.id}`}
            defaultAuthor={profile.displayName ?? ""}
            /* start=1: the studio has just armed a regeneration, so the
               writing starts on its own, once (ScribeFlow guards it). */
            resume={book.regenerating && start === "1" ? { ...book, autoStart: true } : book}
            wallet={{ plan: profile.billing.plan, balance: profile.billing.creditsBalance }}
          />
        </div>
      );
    }
  }

  /* The free account's one book is a right used once: written, or deleted,
     it does not come back. The next ones are Pro, paid in credits. */
  if (profile && profile.billing.plan === "free" && profile.billing.freeBookUsed) {
    /* The free book may still be unfinished (a reload, a closed tab, the
       sidebar link mid-book): the way back to it comes before the wall.
       Null when the list could not be read: then nothing is said about
       whether the free book is still there. */
    const books = await listBooksForUser(profile.id).catch(() => null);
    /* A book being regenerated is a finished book, not "your free book". */
    const unfinished = books?.find(
      (book) => book.status !== "ready" && book.format_slug !== "coloring-book" && !book.regen_op,
    );
    /* Leaving the writing page no longer stops a book: it may well still be
       written in the background (a run holds it, or it is between two
       slices), or its run broke off in the last day and opening it picks the
       writing up again. "Where it stopped" would describe something that
       did not happen. After a Stop, or left alone for over a day, it waits
       for the author. */
    const beingWritten =
      unfinished !== undefined &&
      (listedStatus(unfinished) === "writing" || unfinished.status === "outlining") &&
      !isStopMark(unfinished.run_id) &&
      (!isRunStale(unfinished.updated_at) || writingStalled(unfinished));
    /* The free book is the one no credits paid for. Deleted, it is gone
       for good, and "yours to read" would no longer be true. */
    const freeBookKept = books
      ? books.some((book) => !book.credit_op && book.format_slug !== "coloring-book")
      : null;
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        {/* A run that broke off is picked up from here too, as from the
            dashboard, so "still writing" stays true (the server refuses it
            after a Stop). */}
        <ResumeStalledBooks
          bookIds={unfinished && beingWritten && writingStalled(unfinished) ? [unfinished.id] : []}
        />
        {unfinished ? (
          <section className="rounded-2xl border border-primary/30 bg-primary-soft p-6">
            <p className="text-[10px] font-bold uppercase tracking-wide text-primary-strong">
              Your free book
            </p>
            <p className="mt-1 font-display text-lg font-semibold">
              {unfinished.title ?? unfinished.outline?.title ?? "Untitled book"}
            </p>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              {beingWritten
                ? "Scribe is still writing it in the background. Every finished chapter is saved: open it to follow along."
                : "Scribe hasn't finished it yet. Every finished chapter is saved: pick it up where it stopped."}
            </p>
            <Link
              href={`/create?resume=${unfinished.id}`}
              className="mt-5 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong"
            >
              {beingWritten ? "Open your book" : "Continue writing"}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </section>
        ) : null}
        <UpgradePanel
          title="Your next book"
          body={
            unfinished
              ? "Your free book is the one above: finish it and read it in full. Pro opens the next books, paid in credits, with every export."
              : freeBookKept
                ? "Your free book has been used: it is yours to read in full. Pro opens the next books, paid in credits, with every export."
                : freeBookKept === false
                  ? "You have used your free book and deleted it. Pro opens the next books, paid in credits, with every export."
                  : "Your free book has been used. Pro opens the next books, paid in credits, with every export."
          }
        />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ScribeFlow
        key={`new:${randomUUID()}`}
        defaultAuthor={profile?.displayName ?? ""}
        wallet={{ plan: profile?.billing.plan ?? "free", balance: profile?.billing.creditsBalance ?? 0 }}
      />
    </div>
  );
}
