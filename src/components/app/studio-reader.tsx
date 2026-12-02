"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, BookImage, Palette, PenLine } from "lucide-react";
import { BookCardActions } from "@/components/app/book-card-actions";
import {
  ChapterEditor,
  flushChapterSaves,
  hasUnsavedChapters,
} from "@/components/app/chapter-editor";
import { ThemePicker } from "@/components/app/theme-picker";
import { CoverStudio, type CoverState } from "@/components/app/cover-studio";
import type { BookDesign, BookTheme } from "@/lib/book-design";
import { cn } from "@/lib/cn";

type Chapter = {
  id: string;
  position: number;
  title: string;
  body: string;
  /** The chapter's version on the server, which the editor's saves build on. */
  updatedAt: string;
};

export function StudioReader({
  bookId,
  title,
  subtitle,
  idea,
  status,
  design,
  themes,
  initialThemeId,
  cover,
  chapters,
  freePlan = false,
}: {
  bookId: string;
  title: string;
  subtitle: string | null;
  idea: string;
  status: string;
  /** The format's typographic identity. */
  design: BookDesign;
  /** The three variations available for this format. */
  themes: BookTheme[];
  /** The stored choice, or the deterministic default for this book. */
  initialThemeId: string;
  cover: CoverState;
  chapters: Chapter[];
  /** Free accounts read on screen; exports start with a plan. */
  freePlan?: boolean;
}) {
  const router = useRouter();
  /* Browser Back/Forward reuses the page as it was first rendered, edits
     and covers made since included out. Ask the server for the current
     state on every visit; the page re-keys itself when anything changed. */
  useEffect(() => {
    router.refresh();
  }, [router]);

  /* The cover tab edits the title live; the header follows. */
  const [bookTitle, setBookTitle] = useState(title);
  const [active, setActive] = useState(0);
  const chapter = chapters[active] ?? chapters[0];
  const [mode, setMode] = useState<"edit" | "cover">("edit");
  const [themeId, setThemeId] = useState(initialThemeId);
  const [pickingTheme, setPickingTheme] = useState(false);
  const theme = themes.find((item) => item.id === themeId) ?? themes[0];
  /* What is in the editor right now, saved or not, so the theme thumbnails never lag. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  /* The markdown the server last confirmed for each chapter. Switching
     chapters and coming back shows the saved edits, not the page-load copy. */
  const [bodies, setBodies] = useState<Record<string, string>>(() =>
    Object.fromEntries(chapters.map((item) => [item.id, item.body])),
  );
  /* And the version each of those copies is, so a save never overwrites a newer one. */
  const [versions, setVersions] = useState<Record<string, string | null>>(() =>
    Object.fromEntries(chapters.map((item) => [item.id, item.updatedAt])),
  );

  /* The preview is read from the database. An edit still inside the save
     pause would be missing from it, so it is sent first, and the preview
     opens once the server has it. */
  const previewHref = `/studio/${bookId}/preview`;
  const [leaving, setLeaving] = useState(false);
  const [previewWarning, setPreviewWarning] = useState<string | null>(null);

  async function openPreview(event: MouseEvent<HTMLAnchorElement>) {
    // A new tab or window, or nothing waiting: the plain link does the job.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!hasUnsavedChapters(bookId)) return;
    event.preventDefault();
    if (leaving) return;
    setLeaving(true);
    setPreviewWarning(null);
    const outcome = await flushChapterSaves(bookId);
    setLeaving(false);
    if (outcome === "saved") {
      router.push(previewHref);
      return;
    }
    setPreviewWarning(
      outcome === "timeout"
        ? "Your latest edits are still saving, so the preview would show the older text."
        : "Your latest edits could not be saved yet, so the preview would show the older text.",
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            {status === "ready" ? "Preview" : status}
          </p>
          <h1 className="mt-1 font-display text-3xl font-extrabold tracking-tight">
            {bookTitle}
          </h1>
          {subtitle ? (
            <p className="mt-2 text-muted-foreground">{subtitle}</p>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">Idea: {idea}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Link
            href="/books"
            className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
          >
            ← My eBooks
          </Link>
          <BookCardActions bookId={bookId} title={bookTitle} redirectTo="/books" />
        </div>
      </div>

      {status !== "ready" ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm"
        >
          <span className="font-medium">
            Scribe hasn&apos;t finished this book yet. Pick it up where it stopped.
          </span>
          <Link
            href={`/create?resume=${bookId}`}
            className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
          >
            Continue writing
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <aside className="h-fit rounded-2xl border-2 border-border bg-background p-3 lg:sticky lg:top-6">
          <p className="px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            Chapters
          </p>
          <ol className="mt-1 space-y-0.5">
            {chapters.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setActive(item.position)}
                  className={`w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                    active === item.position
                      ? "bg-primary/25 font-semibold text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  <span className="mr-2 text-xs opacity-60">
                    {item.position + 1}.
                  </span>
                  {item.title}
                </button>
              </li>
            ))}
          </ol>
        </aside>

        <article className="min-h-[70vh] rounded-2xl border-2 border-foreground bg-background p-6 shadow-sm sm:p-8 lg:p-10">
          {/* One toolbar, always in the same place: modes on the left, the
              theme and the way forward on the right. The chapter title sits
              under it, so a long title can never push the controls around. */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
            <div
              role="group"
              aria-label="Studio mode"
              className="inline-flex shrink-0 rounded-full border border-border bg-background p-0.5"
            >
              {(
                [
                  { value: "edit", label: "Edit", icon: PenLine },
                  { value: "cover", label: "Cover", icon: BookImage },
                ] as const
              ).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={mode === item.value}
                  onClick={() => setMode(item.value)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors",
                    mode === item.value
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <item.icon className="size-3.5" aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                aria-pressed={pickingTheme}
                onClick={() => {
                  setPickingTheme((open) => !open);
                  setMode("edit");
                }}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-xs font-semibold transition-colors",
                  pickingTheme ? "bg-primary-soft text-primary-strong" : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <Palette className="size-3.5" aria-hidden="true" />
                Theme
              </button>
              <Link
                href={previewHref}
                onClick={(event) => void openPreview(event)}
                aria-busy={leaving}
                className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
              >
                {leaving ? "Saving…" : "Preview the book"}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
          {previewWarning ? (
            <p role="alert" className="mt-3 text-right text-xs text-destructive">
              {previewWarning}{" "}
              <Link
                href={previewHref}
                className="font-semibold underline underline-offset-2"
              >
                Open the preview anyway
              </Link>
            </p>
          ) : null}

          <div className="mt-5">
            <h2 className="font-display text-2xl font-bold">
              {mode === "cover"
                ? "Cover"
                : `${chapter?.position != null ? `${chapter.position + 1}. ` : ""}${chapter?.title ?? "Chapter"}`}
            </h2>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {mode === "edit"
                ? "Click into the text to edit. Changes save on their own."
                : "Three complete covers per run. Pick the one you want."}
            </p>
          </div>

          {/* Kept mounted and only hidden: covers generated in this session
              must survive a trip to Edit or Preview and back. */}
          <div className="mt-6" hidden={mode !== "cover"}>
            <CoverStudio bookId={bookId} title={bookTitle} initial={cover} />
          </div>

          {chapter && pickingTheme && mode !== "cover" ? (
            <div className="mt-5">
              <ThemePicker
                bookId={bookId}
                design={design}
                themes={themes}
                themeId={theme.id}
                markdown={drafts[chapter.id] ?? bodies[chapter.id] ?? chapter.body}
                chapterNumber={chapter.position + 1}
                chapterTitle={chapter.title}
                bookTitle={bookTitle}
                onChange={setThemeId}
              />
            </div>
          ) : null}

          {chapter && mode !== "cover" ? (
            <>
              {/* The editor stays mounted while previewing so pending edits
                  and their save keep running; it is only hidden. */}
              <div className="mt-6" hidden={mode !== "edit"}>
                {/* One editor, one chapter: the key tears it down and rebuilds
                    it on every switch, so the whole book is never loaded at once. */}
                <ChapterEditor
                  key={chapter.id}
                  bookId={bookId}
                  chapterId={chapter.id}
                  markdown={bodies[chapter.id] ?? chapter.body}
                  version={versions[chapter.id] ?? chapter.updatedAt}
                  onSaved={(chapterId, markdown, version) => {
                    setBodies((prev) => ({ ...prev, [chapterId]: markdown }));
                    setVersions((prev) => ({ ...prev, [chapterId]: version }));
                  }}
                  onDraft={(chapterId, markdown) =>
                    setDrafts((prev) => ({ ...prev, [chapterId]: markdown }))
                  }
                />
              </div>

            </>
          ) : null}
        </article>
      </div>

      {freePlan ? (
        <div className="rounded-2xl border-2 border-dashed border-primary/50 bg-primary-soft/50 p-6">
          <p className="font-display text-base font-semibold text-primary-strong">
            Reading is free. Downloads come with the Studio plan.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            With a plan, the PDF, EPUB, Word and Amazon KDP files are one click away, ready to sell.
          </p>
          <div className="mt-4 flex flex-wrap gap-4 text-sm font-semibold">
            <Link
              href="/pricing"
              className="text-primary underline-offset-4 hover:underline"
            >
              See the plans
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
