import type { Metadata } from "next";
import Link from "next/link";
import { BookCardActions, type DeleteNote } from "@/components/app/book-card-actions";
import { PendingIdeaBanner } from "@/components/app/pending-idea-banner";
import {
  BookOpen,
  Clock,
  Layers,
  Lock,
  PenLine,
  Plus,
  Trophy,
  Zap,
} from "lucide-react";
import { getCurrentProfile } from "@/lib/auth/session";
import { DEFAULT_TIER } from "@/lib/billing/plans";
import { getUserBookStats, listBooksForUser, type BookRow } from "@/lib/books";
import { getFormat } from "@/lib/generation/prompts";
import { UpgradeTrigger } from "@/components/app/upgrade-dialog";

export const metadata: Metadata = {
  title: "Dashboard",
  robots: { index: false, follow: false },
};

/* What deleting this book does not give back, said in the confirmation.
   The DELETE route refunds a paid book only when nothing was made: a
   finished book, a coloring book past "draft" (its first drawn page) or a
   book with a cover surely was; for the others the sentence says when the
   credits come back. Same rule on My eBooks and in the studio. */
function deleteNoteFor(book: BookRow, freeBookSpent: boolean): DeleteNote | undefined {
  if (!book.credit_op) return freeBookSpent ? "free-book" : undefined;
  if ((book.credits_charged ?? 0) <= 0) return undefined;
  const hasCover = (book.cover_candidates ?? []).length > 0 || Boolean(book.cover_url);
  // A book being regenerated was finished before: its credits were surely used.
  const made =
    book.format_slug === "coloring-book" ? book.status !== "draft" : book.status === "ready" || Boolean(book.regen_op);
  return made || hasCover ? "credits-spent" : "credits-if-made";
}

export default async function DashboardPage() {
  const profile = await getCurrentProfile();
  if (!profile) return null;

  const [stats, books] = await Promise.all([
    getUserBookStats(profile.id),
    listBooksForUser(profile.id, 5),
  ]);

  const firstName =
    profile.displayName?.split(" ")[0] ??
    profile.email?.split("@")[0] ??
    "there";

  /* A free account whose one free book is used (written, or deleted) cannot
     start another: every "new book" door leads to Pro instead. */
  const freeBookSpent = profile.billing.plan === "free" && profile.billing.freeBookUsed;
  /* No book yet and none ever made: a first visit, not a return. */
  const firstVisit = stats.totalBooks === 0 && !profile.billing.freeBookUsed;

  const achievements = [
    {
      title: "First ebook",
      body: "Created your first ebook",
      icon: Trophy,
      earned: stats.totalBooks >= 1,
    },
    {
      title: "Publisher",
      body: "Created 5+ ebooks",
      icon: BookOpen,
      earned: stats.totalBooks >= 5,
    },
    {
      title: "Speedy creator",
      body: "Finished a ready ebook",
      icon: Zap,
      earned: stats.readyBooks >= 1,
    },
    {
      title: "Dedicated author",
      body: "Wrote 5,000+ words",
      icon: Clock,
      earned: stats.wordsWritten >= 5000,
    },
  ];

  return (
    <div className="mx-auto flex min-h-full max-w-6xl flex-col gap-8 pb-4">
      <PendingIdeaBanner />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-[2rem] font-extrabold tracking-tight sm:text-4xl">
            {firstVisit ? "Welcome" : "Welcome back"}, {firstName}
          </h1>
          <p className="mt-2 text-[15px] text-muted-foreground">
            {firstVisit
              ? "Start your first book: it takes a few minutes."
              : freeBookSpent
                ? stats.totalBooks > 0
                  ? "Pick up where you left off."
                  : "Your free book has been used. The next ones come with Pro."
                : "Pick up where you left off or start something new."}
          </p>
        </div>
        {freeBookSpent ? (
          <UpgradeTrigger className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary shadow-[0_6px_18px_rgba(212,160,23,0.35)] transition-transform hover:-translate-y-0.5">
            <Lock className="size-4" aria-hidden="true" />
            Get Pro for your next book
          </UpgradeTrigger>
        ) : (
          <Link href="/create" className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary shadow-[0_6px_18px_rgba(212,160,23,0.35)] transition-transform hover:-translate-y-0.5">
            <Plus className="size-4" aria-hidden="true" />
            New ebook
          </Link>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Total ebooks"
          value={stats.totalBooks}
          icon={BookOpen}
        />
        <StatCard
          label="Chapters generated"
          value={stats.chaptersGenerated}
          icon={Layers}
        />
        <StatCard
          label="Words written"
          value={stats.wordsWritten}
          icon={PenLine}
        />
      </div>

      <section>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-bold">Recent projects</h2>
          <Link
            href="/books"
            className="text-sm font-semibold text-primary-strong hover:underline"
          >
            View all →
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {freeBookSpent ? (
            <UpgradeTrigger
              className="group flex min-h-[220px] flex-col rounded-2xl border-2 border-dashed border-primary/50 bg-primary-soft/50 p-4 transition-all hover:-translate-y-0.5 hover:border-primary"
            >
              <div className="flex flex-1 items-center justify-center rounded-xl bg-background/70">
                <Lock className="size-7 text-primary-strong transition-transform group-hover:scale-110" aria-hidden="true" />
              </div>
              <p className="mt-4 font-display text-base font-bold">
                Your next book comes with Pro
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Your free book has been used. Get Pro · from ${DEFAULT_TIER.price}/mo
              </p>
            </UpgradeTrigger>
          ) : (
            <Link
              href="/create"
              className="group flex min-h-[220px] flex-col rounded-2xl border border-dashed border-foreground/15 bg-background p-4 shadow-[0_4px_20px_rgba(0,0,0,0.03)] transition-all hover:-translate-y-0.5 hover:border-primary/40"
            >
              <div className="flex flex-1 items-center justify-center rounded-xl bg-[#efe8dc]">
                <Plus className="size-8 text-muted-foreground transition-transform group-hover:scale-110" aria-hidden="true" />
              </div>
              <p className="mt-4 font-display text-base font-bold">
                Start new project
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Create from scratch
              </p>
            </Link>
          )}

          {books.map((book) => {
            const format = getFormat(book.format_slug);
            const cardClass =
              "block h-full rounded-2xl border border-border/80 bg-background p-5 pb-12 shadow-[0_4px_20px_rgba(0,0,0,0.04)] transition-all hover:-translate-y-0.5 hover:shadow-[0_8px_28px_rgba(0,0,0,0.07)]";
            const cardTitle = book.title ?? book.idea;
            const card = (
              <>
                <p className="text-[10px] font-bold uppercase tracking-wide text-primary-strong">
                  {format?.name ?? book.format_slug} · {book.regen_op ? "Regenerating" : book.status}
                </p>
                <p className="mt-2 font-display text-base font-bold line-clamp-2">
                  {book.title ?? book.idea}
                </p>
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {book.subtitle ?? book.idea}
                </p>
              </>
            );
            return (
              <BookCardActions
                key={book.id}
                bookId={book.id}
                title={cardTitle}
                note={deleteNoteFor(book, freeBookSpent)}
              >
                {book.format_slug === "coloring-book" ? (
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
      </section>

      <section className="mt-auto pt-10">
        <h2 className="mb-4 font-display text-xl font-bold">
          Your achievements
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {achievements.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className={`rounded-2xl border border-border/80 bg-background p-5 shadow-[0_4px_16px_rgba(0,0,0,0.03)] ${
                  item.earned ? "ring-2 ring-primary/40" : "opacity-75"
                }`}
              >
                <span
                  className={`inline-flex size-10 items-center justify-center rounded-xl ${
                    item.earned
                      ? "bg-primary/20 text-primary-strong"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <p className="mt-3 font-display text-sm font-bold">
                  {item.title}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{item.body}</p>
                <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                  {item.earned ? "Earned" : "Not earned yet"}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: typeof BookOpen;
}) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-background p-5 shadow-[0_4px_20px_rgba(0,0,0,0.04)]">
      <span className="inline-flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary-strong">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 font-display text-3xl font-extrabold tracking-tight">
        {value}
      </p>
      <Icon
        className="pointer-events-none absolute -right-3 -bottom-3 size-24 text-primary/10"
        aria-hidden="true"
      />
    </div>
  );
}
