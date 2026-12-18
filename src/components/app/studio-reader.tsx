"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, BookImage, Loader2, Palette, PenLine, RefreshCw, TriangleAlert } from "lucide-react";
import { BookCardActions, type DeleteNote } from "@/components/app/book-card-actions";
import {
  ChapterEditor,
  flushChapterSaves,
  hasUnsavedChapters,
  latestChapterVersion,
} from "@/components/app/chapter-editor";
import { ThemePicker } from "@/components/app/theme-picker";
import { CoverStudio, type CoverState } from "@/components/app/cover-studio";
import { UpgradePanel } from "@/components/app/upgrade-panel";
import { RegeneratePanel } from "@/components/app/regenerate-panel";
import type { BookDesign, BookTheme } from "@/lib/book-design";
import { cn } from "@/lib/cn";
import { describePlaceholders, findPlaceholders } from "@/lib/sectors/shared/checks";

type Chapter = {
  id: string;
  position: number;
  title: string;
  body: string;
  /** The chapter's version on the server, which the editor's saves build on. */
  updatedAt: string;
  /** An earlier version exists that "Switch back" restores (the text itself stays on the server). */
  hasPrevious?: boolean;
  /** A chapter regeneration is writing it right now. */
  rewriting?: boolean;
};

/** Paid regeneration, as the server sees it for this book. Null: not offered. */
export type RegenState = {
  bookCost: number;
  chapterCost: number;
  /** A whole-book regeneration is armed or paused: the text is frozen. */
  inProgress: boolean;
  started: boolean;
  /** It failed and its automatic rollback could not run. */
  failed: boolean;
  rewritten: number;
  total: number;
};

/* Server codes in plain words. */
function regenErrorText(code: string, refunded = 0, cost = 5): string {
  switch (code) {
    case "generating":
    case "regenerating":
      return "Scribe is busy with this book right now. Try again when it's done.";
    case "outline_mismatch":
      return "This book's chapters no longer match its plan, so it can't be regenerated as a whole. Regenerate chapters one by one instead.";
    case "busy":
    case "in_progress":
      return "This chapter is already being rewritten.";
    case "conflict":
      return "This chapter changed in another tab. Reload the page, then try again.";
    case "regen_failed":
      return refunded > 0
        ? `Scribe couldn't rewrite this chapter. It's unchanged and your ${refunded} credits are back.`
        : `Scribe couldn't rewrite this chapter. It's unchanged; the ${cost} credits had expired with your last renewal.`;
    case "call_too_short":
    case "regen_unavailable":
    case "openai_not_configured":
      return "Regenerating is unavailable right now. Nothing was charged.";
    case "nothing_to_restore":
      return "There's no earlier version to switch back to.";
    case "insufficient_credits":
      return "You don't have enough credits for this. Move up a tier, or wait for your renewal.";
    case "upgrade_required":
      return "Regenerating comes with Pro.";
    case "rate_limited":
      return "You've hit the hourly limit. Give it an hour and try again.";
    case "request_spent":
    case "retry_same":
      return "Something went wrong on our side. Press the button again: you will not be charged twice.";
    case "network":
      return "Could not reach the server. Check your connection, then try again.";
    default:
      return "Something went wrong on our side. Try again in a moment.";
  }
}

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function replyOf(res: Response): Promise<Record<string, unknown>> {
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return json && typeof json === "object" ? json : {};
}

function codeOf(res: Response, json: Record<string, unknown>): string {
  if (typeof json.error === "string" && json.error) return json.error;
  if (res.status === 429) return "rate_limited";
  return "server";
}

const WATCH_POLL_MS = 5_000;
/* A rewrite holds its chapter for six minutes at most; then it is settled. */
const WATCH_MAX_MS = 7 * 60_000;
const CANCEL_WAIT_MS = 80_000;
const CANCEL_POLL_MS = 4_000;

type Panel =
  | { kind: "chapter"; chapterId: string; requestId: string }
  | { kind: "book"; requestId: string }
  | { kind: "upsell" };

type Notice = { chapterId: string | null; text: string; action?: "switch-back" | "switch-new"; error?: boolean };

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
  deleteNote,
  balance: initialBalance = 0,
  regen = null,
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
  /** Free accounts read on screen; exports and new covers come with Pro. */
  freePlan?: boolean;
  /** What deleting this book does not give back, said in the confirmation. */
  deleteNote?: DeleteNote;
  /** Pro credits left, shown before any paid regeneration. */
  balance?: number;
  /** Paid regeneration for this book; null when it is not offered. */
  regen?: RegenState | null;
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

  /* ── Paid regeneration ───────────────────────────────────────────── */
  const [credits, setCredits] = useState(initialBalance);
  /* The new balance, here and in the sidebar (which listens for it). */
  const announceCredits = useCallback((balance: number) => {
    setCredits(balance);
    window.dispatchEvent(new CustomEvent("ebookstudio:credits", { detail: balance }));
  }, []);
  const [hasPrevious, setHasPrevious] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(chapters.map((item) => [item.id, item.hasPrevious === true])),
  );
  const [rewriting, setRewriting] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(chapters.map((item) => [item.id, item.rewriting === true])),
  );
  /* Bumped when a chapter's text changes under the editor (a new version,
     a switch back): the editor is rebuilt on the new text and version. */
  const [editorRevs, setEditorRevs] = useState<Record<string, number>>({});
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [switching, setSwitching] = useState(false);
  const [regenAction, setRegenAction] = useState<"cancel" | "restore" | null>(null);
  const [regenMessage, setRegenMessage] = useState<{ text: string; done: boolean } | null>(null);
  /* Request ids to reuse after an answer that never arrived (same id, same charge). */
  const retryIds = useRef<Record<string, string>>({});
  const watching = useRef<Set<string>>(new Set());
  const frozen = Boolean(regen?.inProgress);
  const canRegenerate = Boolean(regen) && status === "ready" && !frozen;

  /* Fields to fill in, or words to the author, that the writing could not
     remove (src/lib/sectors/shared/checks.ts): such a chapter is marked
     here instead of being delivered in silence. Read from what is in the
     editor, so the mark goes as soon as the author fixes the text. */
  const needsLook = useMemo(
    () =>
      Object.fromEntries(
        chapters.map((item) => [
          item.id,
          findPlaceholders(drafts[item.id] ?? bodies[item.id] ?? item.body, { subject: `${idea}\n${bookTitle}` }),
        ]),
      ),
    [chapters, drafts, bodies, idea, bookTitle],
  );

  /* Puts a chapter's server copy on screen and rebuilds its editor on it. */
  const applyChapter = useCallback(
    (update: { id: string; body: string; updatedAt: string | null; hasPrevious?: boolean }) => {
      setBodies((prev) => ({ ...prev, [update.id]: update.body }));
      setVersions((prev) => ({ ...prev, [update.id]: update.updatedAt }));
      if (update.hasPrevious !== undefined) {
        setHasPrevious((prev) => ({ ...prev, [update.id]: update.hasPrevious === true }));
      }
      setEditorRevs((prev) => ({ ...prev, [update.id]: (prev[update.id] ?? 0) + 1 }));
    },
    [],
  );

  /* A chapter regeneration this page is not waiting on (another tab, a
     reload, a dropped connection): look at the book until it lets go of the
     chapter, then show what it left. */
  const watchChapter = useCallback(
    (chapterId: string) => {
      if (watching.current.has(chapterId)) return;
      watching.current.add(chapterId);
      setRewriting((prev) => ({ ...prev, [chapterId]: true }));
      const giveUpAt = Date.now() + WATCH_MAX_MS;
      void (async () => {
        try {
          while (Date.now() < giveUpAt) {
            await new Promise((resolve) => window.setTimeout(resolve, WATCH_POLL_MS));
            const res = await fetch(`/api/books/${bookId}`, { cache: "no-store" }).catch(() => null);
            if (!res?.ok) continue;
            const json = (await replyOf(res)) as {
              chapters?: { id: string; body: string; updatedAt: string; rewriting?: boolean; hasPrevious?: boolean }[];
            };
            const row = json.chapters?.find((item) => item.id === chapterId);
            if (!row) return;
            if (row.rewriting) continue;
            // Settled one way or the other: the next press is a new request.
            delete retryIds.current[chapterId];
            applyChapter({ id: row.id, body: row.body, updatedAt: row.updatedAt, hasPrevious: row.hasPrevious });
            return;
          }
        } finally {
          watching.current.delete(chapterId);
          setRewriting((prev) => ({ ...prev, [chapterId]: false }));
        }
      })();
    },
    [bookId, applyChapter],
  );

  // A chapter still being rewritten when the page opened.
  useEffect(() => {
    for (const item of chapters) if (item.rewriting) watchChapter(item.id);
  }, [chapters, watchChapter]);

  async function flushFirst(): Promise<boolean> {
    const outcome = await flushChapterSaves(bookId);
    return outcome === "saved";
  }

  function openPanel(kind: "chapter" | "book") {
    setPanelError(null);
    if (freePlan) {
      setPanel({ kind: "upsell" });
      return;
    }
    const key = kind === "chapter" ? chapter?.id ?? "" : "book";
    const requestId = retryIds.current[key] ?? newRequestId();
    retryIds.current[key] = requestId;
    setPanel(kind === "chapter" ? { kind: "chapter", chapterId: key, requestId } : { kind: "book", requestId });
  }

  async function regenerateChapter(target: { chapterId: string; requestId: string }, instruction: string) {
    setPanelBusy(true);
    setPanelError(null);
    if (!(await flushFirst())) {
      setPanelBusy(false);
      setPanelError("Your latest edits are still saving. Try again in a moment.");
      return;
    }
    const { chapterId, requestId } = target;
    setPanelBusy(false);
    setPanel(null);
    setNotice(null);
    setRewriting((prev) => ({ ...prev, [chapterId]: true }));
    let res: Response;
    try {
      res = await fetch(`/api/books/${bookId}/chapters/${chapterId}/regenerate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          baseUpdatedAt: latestChapterVersion(chapterId, versions[chapterId] ?? null),
          ...(instruction ? { instruction } : {}),
        }),
      });
    } catch {
      // The server may well be writing it: watch the chapter rather than guess.
      watchChapter(chapterId);
      return;
    }
    const json = await replyOf(res);
    if (res.ok) {
      delete retryIds.current[chapterId];
      setRewriting((prev) => ({ ...prev, [chapterId]: false }));
      applyChapter({
        id: chapterId,
        body: String(json.body ?? ""),
        updatedAt: typeof json.updatedAt === "string" ? json.updatedAt : null,
        hasPrevious: json.hasPrevious === true,
      });
      if (typeof json.balance === "number") announceCredits(json.balance);
      setNotice(
        json.kept === true
          ? {
              chapterId,
              text: "You edited this chapter meanwhile. Your text stays; the new version is one click away:",
              action: "switch-new",
            }
          : json.replayed === true
            ? { chapterId, text: "This chapter's new version is in place.", action: "switch-back" }
            : {
                chapterId,
                text: `New version saved. ${Number(json.charged ?? regen?.chapterCost ?? 5)} credits used.`,
                action: "switch-back",
              },
      );
      return;
    }
    const code = codeOf(res, json);
    if (code === "in_progress") {
      watchChapter(chapterId);
      return;
    }
    if (code !== "retry_same" && res.status < 500) delete retryIds.current[chapterId];
    if (code === "regen_failed") delete retryIds.current[chapterId];
    if (typeof json.balance === "number") announceCredits(json.balance);
    setRewriting((prev) => ({ ...prev, [chapterId]: false }));
    setNotice({
      chapterId,
      error: true,
      text: regenErrorText(code, Number(json.refunded ?? 0), regen?.chapterCost ?? 5),
    });
  }

  async function regenerateBook(requestId: string) {
    setPanelBusy(true);
    setPanelError(null);
    if (!(await flushFirst())) {
      setPanelBusy(false);
      setPanelError("Your latest edits are still saving. Try again in a moment.");
      return;
    }
    let res: Response;
    try {
      res = await fetch(`/api/books/${bookId}/regenerate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId }),
      });
    } catch {
      // Same id on the next press: it is never charged twice.
      setPanelBusy(false);
      setPanelError(regenErrorText("network"));
      return;
    }
    const json = await replyOf(res);
    if (res.ok) {
      delete retryIds.current.book;
      router.push(`/create?resume=${bookId}&start=1`);
      return;
    }
    const code = codeOf(res, json);
    if (code === "request_spent") {
      retryIds.current.book = newRequestId();
      setPanel({ kind: "book", requestId: retryIds.current.book });
    } else if (code !== "retry_same" && res.status < 500) {
      delete retryIds.current.book;
    }
    if (typeof json.balance === "number") setCredits(json.balance);
    setPanelBusy(false);
    setPanelError(regenErrorText(code));
  }

  /* "Switch back": the chapter's text and its previous version trade places
     (free, and it toggles). Without a chapter, every chapter switches. */
  async function switchVersion(chapterId: string | null) {
    if (switching) return;
    setSwitching(true);
    setNotice(null);
    try {
      if (!(await flushFirst())) {
        setNotice({ chapterId, error: true, text: "Your latest edits are still saving. Try again in a moment." });
        return;
      }
      let res: Response;
      try {
        res = await fetch(`/api/books/${bookId}/restore`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            chapterId
              ? { chapterId, baseUpdatedAt: latestChapterVersion(chapterId, versions[chapterId] ?? null) }
              : {},
          ),
        });
      } catch {
        setNotice({ chapterId, error: true, text: regenErrorText("network") });
        return;
      }
      const json = await replyOf(res);
      if (!res.ok) {
        setNotice({ chapterId, error: true, text: regenErrorText(codeOf(res, json)) });
        return;
      }
      const changed = Array.isArray(json.chapters)
        ? (json.chapters as { id: string; body: string; updatedAt: string; hasPrevious: boolean }[])
        : [];
      for (const row of changed) applyChapter(row);
      setNotice(
        chapterId
          ? { chapterId, text: "Switched versions. You can switch again at any time.", action: "switch-back" }
          : { chapterId: null, text: "Every chapter is back to its previous version. Do it again to undo." },
      );
    } finally {
      setSwitching(false);
    }
  }

  /* A paused regeneration: stop any run still holding the book, then end it
     (Cancel). A failed one is put back and refunded (Restore). */
  async function endRegeneration(action: "cancel" | "restore") {
    if (regenAction) return;
    setRegenAction(action);
    setRegenMessage(null);
    if (action === "cancel") {
      await fetch(`/api/books/${bookId}/generate`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => null);
    }
    const giveUpAt = Date.now() + CANCEL_WAIT_MS;
    try {
      while (true) {
        const res = await fetch(`/api/books/${bookId}/regenerate`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const json = await replyOf(res);
        if (res.ok) {
          const refunded = Number(json.refunded ?? 0);
          if (json.restored === true) {
            setRegenMessage({
              done: true,
              text:
                refunded > 0
                  ? `Your book is back exactly as it was, and your ${refunded} credits are back.`
                  : "Your book is back exactly as it was; the credits had already expired with your last renewal.",
            });
          } else {
            const kept = Number(json.kept ?? 0);
            setRegenMessage({
              done: true,
              text: `Cancelled. ${kept} ${kept === 1 ? "chapter keeps its" : "chapters keep their"} new text, the rest are back as they were.${
                refunded > 0 ? ` Scribe hadn't started, so your ${refunded} credits are back.` : ""
              }`,
            });
          }
          return;
        }
        const code = codeOf(res, json);
        if (code === "generating" && Date.now() < giveUpAt) {
          await new Promise((resolve) => window.setTimeout(resolve, CANCEL_POLL_MS));
          continue;
        }
        if (code === "not_regenerating") {
          router.refresh();
          return;
        }
        setRegenMessage({ done: false, text: regenErrorText(code) });
        return;
      }
    } catch {
      setRegenMessage({ done: false, text: regenErrorText("network") });
    } finally {
      setRegenAction(null);
    }
  }

  const anyPrevious = Object.values(hasPrevious).some(Boolean);
  const chapterRewriting = chapter ? rewriting[chapter.id] === true : false;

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
            {frozen ? "Regenerating" : status === "ready" ? "Preview" : status}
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
          <BookCardActions bookId={bookId} title={bookTitle} redirectTo="/books" note={deleteNote} />
        </div>
      </div>

      {frozen && regen ? (
        <div
          role={regen.failed ? "alert" : "status"}
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm",
            regen.failed && !regenMessage?.done ? "border-destructive/40 bg-background" : "border-primary/30 bg-primary-soft",
          )}
        >
          <span className="font-medium">
            {regenMessage
              ? regenMessage.text
              : regen.failed
                ? "The regeneration couldn't finish. Try again for free, or put your book back as it was and get your credits back."
                : `Regenerating: ${regen.rewritten} of ${regen.total} chapters rewritten. Editing and exports are paused until it's done.`}
          </span>
          {regenMessage?.done ? (
            <button
              type="button"
              onClick={() => router.refresh()}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong sm:w-auto"
            >
              Open the book
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </button>
          ) : (
            <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <button
                type="button"
                disabled={regenAction !== null}
                onClick={() => void endRegeneration(regen.failed ? "restore" : "cancel")}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:border-foreground disabled:opacity-60 sm:w-auto"
              >
                {regenAction ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                {regen.failed ? "Restore my book and refund" : "Cancel and keep the old text"}
              </button>
              <Link
                href={`/create?resume=${bookId}&start=1`}
                aria-disabled={regenAction !== null}
                className={cn(
                  "inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong sm:w-auto",
                  regenAction !== null && "pointer-events-none opacity-60",
                )}
              >
                {regen.failed ? "Try again (free)" : "Resume regeneration"}
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </span>
          )}
        </div>
      ) : status !== "ready" ? (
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
                  {needsLook[item.id]?.length ? (
                    <TriangleAlert
                      className="ml-1.5 inline size-3 text-destructive align-[-2px]"
                      aria-label="This chapter needs a look"
                    />
                  ) : null}
                  {rewriting[item.id] ? (
                    <Loader2 className="ml-1.5 inline size-3 animate-spin align-[-2px]" aria-label="Being rewritten" />
                  ) : null}
                </button>
              </li>
            ))}
          </ol>
          {canRegenerate && regen ? (
            <div className="mt-3 space-y-2 border-t border-border pt-3">
              <button
                type="button"
                onClick={() => openPanel("book")}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground hover:border-foreground"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                {freePlan ? (
                  <>
                    Regenerate the whole book
                    <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-strong">
                      Pro
                    </span>
                  </>
                ) : (
                  `Regenerate the whole book · ${regen.bookCost} credits`
                )}
              </button>
              {anyPrevious ? (
                <button
                  type="button"
                  disabled={switching}
                  onClick={() => void switchVersion(null)}
                  className="w-full cursor-pointer px-2 text-left text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-60"
                >
                  Restore the previous version of every chapter
                </button>
              ) : null}
            </div>
          ) : null}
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
              {frozen ? null : (
                <Link
                  href={previewHref}
                  onClick={(event) => void openPreview(event)}
                  aria-busy={leaving}
                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
                >
                  {leaving ? "Saving…" : "Preview the book"}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              )}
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
            {mode === "edit" ? (
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {frozen
                    ? "Scribe is regenerating this book. The text is read-only until it's done."
                    : chapterRewriting
                      ? "Scribe is rewriting this chapter… about a minute. You can leave this page: the new version will be here when you come back."
                      : "Click into the text to edit. Changes save on their own."}
                </p>
                {canRegenerate && regen && chapter && !chapterRewriting ? (
                  <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
                    {hasPrevious[chapter.id] ? (
                      <button
                        type="button"
                        disabled={switching}
                        onClick={() => void switchVersion(chapter.id)}
                        className="cursor-pointer text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-60"
                      >
                        Switch back
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => openPanel("chapter")}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground hover:border-foreground sm:w-auto"
                    >
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      {freePlan ? (
                        <>
                          Regenerate this chapter
                          <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary-strong">
                            Pro
                          </span>
                        </>
                      ) : (
                        `Regenerate this chapter · ${regen.chapterCost} credits`
                      )}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-muted-foreground">
                {freePlan
                  ? "Your book's cover. New covers come with Pro."
                  : "Three complete covers per run. Pick the one you want."}
              </p>
            )}
            {mode === "edit" && notice && (notice.chapterId === null || notice.chapterId === chapter?.id) ? (
              <p
                role={notice.error ? "alert" : "status"}
                className={cn("mt-2 text-xs", notice.error ? "text-destructive" : "text-foreground")}
              >
                {notice.text}{" "}
                {notice.action && notice.chapterId && canRegenerate && hasPrevious[notice.chapterId] ? (
                  <button
                    type="button"
                    disabled={switching}
                    onClick={() => void switchVersion(notice.chapterId)}
                    className="cursor-pointer font-semibold underline underline-offset-2 disabled:opacity-60"
                  >
                    {notice.action === "switch-new" ? "Switch to the new version" : "Switch back"}
                  </button>
                ) : null}
              </p>
            ) : null}
            {mode === "edit" && chapter && needsLook[chapter.id]?.length ? (
              <p role="status" className="mt-2 flex items-start gap-1.5 text-xs text-destructive">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  This chapter needs a look: it contains {describePlaceholders(needsLook[chapter.id])}. Edit these out
                  before you share the book{canRegenerate ? ", or regenerate the chapter" : ""}.
                </span>
              </p>
            ) : null}
          </div>

          {/* Kept mounted and only hidden: covers generated in this session
              must survive a trip to Edit or Preview and back. */}
          <div className="mt-6" hidden={mode !== "cover"}>
            <CoverStudio bookId={bookId} title={bookTitle} initial={cover} pro={!freePlan} />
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
                {/* Paused or armed regeneration: a chapter not rewritten yet is
                    empty here because its text is set aside on the server. */}
                {frozen && !(bodies[chapter.id] ?? chapter.body).trim() ? (
                  <p className="rounded-2xl border border-border bg-surface-warm px-4 py-6 text-sm text-muted-foreground">
                    Scribe hasn&apos;t rewritten this chapter yet. Its earlier text is kept safe: carry on with the
                    regeneration to rewrite it, or cancel it to get the earlier text back.
                  </p>
                ) : (
                /* One editor, one chapter: the key tears it down and rebuilds
                    it on every switch, so the whole book is never loaded at once. */
                <ChapterEditor
                  key={`${chapter.id}:${editorRevs[chapter.id] ?? 0}`}
                  readOnly={frozen || chapterRewriting}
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
                )}
              </div>

            </>
          ) : null}
        </article>
      </div>

      {panel?.kind === "upsell" ? (
        <RegeneratePanel kind="upsell" onClose={() => setPanel(null)} />
      ) : panel?.kind === "chapter" && regen ? (
        <RegeneratePanel
          kind="chapter"
          chapterTitle={chapters.find((item) => item.id === panel.chapterId)?.title ?? "this chapter"}
          hasPrevious={hasPrevious[panel.chapterId] === true}
          cost={regen.chapterCost}
          balance={credits}
          busy={panelBusy}
          error={panelError}
          onConfirm={(instruction) => void regenerateChapter(panel, instruction)}
          onClose={() => setPanel(null)}
        />
      ) : panel?.kind === "book" && regen ? (
        <RegeneratePanel
          kind="book"
          total={regen.total}
          hasPrevious={anyPrevious}
          cost={regen.bookCost}
          balance={credits}
          busy={panelBusy}
          error={panelError}
          onConfirm={() => void regenerateBook(panel.requestId)}
          onClose={() => setPanel(null)}
        />
      ) : null}

      {freePlan ? (
        <UpgradePanel
          title="Reading is free. Downloads come with Pro."
          body="With Pro, the PDF, EPUB, Word and Amazon KDP files are one click away, ready to sell."
        />
      ) : null}
    </div>
  );
}
