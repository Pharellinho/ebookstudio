"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Quote,
} from "lucide-react";
import { chapterExtensions } from "@/lib/editor/chapter-extensions";
import { applyFaithfulTextEncoding } from "@/lib/editor/faithful-text";
import { cn } from "@/lib/cn";

const SAVE_DEBOUNCE_MS = 2000;
/* A save that failed for a passing reason is sent again on its own, sooner
   at first, then every half minute for as long as the page is open. */
const RETRY_DELAYS_MS = [3_000, 6_000, 15_000, 30_000];
/* Browsers refuse a keepalive request once the keepalive bodies in flight
   add up to 64 KiB, counted in bytes, across the whole page. */
const KEEPALIVE_BUDGET_BYTES = 60_000;
/* At most this many unconfirmed texts are named to the server (it reads as many). */
const SENT_HASHES_MAX = 20;

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: Date }
  | { kind: "error"; message: string };

const IDLE: SaveState = { kind: "idle" };

type Failure = {
  message: string;
  /** Sent again on a timer: the cause is expected to pass. */
  retry: boolean;
  /** Saving stops for this chapter: sending again could only do harm. */
  halt: boolean;
};

function failureFor(status: number | null, code: string | undefined): Failure {
  if (status === 409 && code === "conflict") {
    return {
      message:
        "This chapter was changed in another tab or on another device. Your version is still on screen: copy what you need, then reload the page to see the newer one.",
      retry: false,
      halt: true,
    };
  }
  if (status === 409) {
    return {
      message: "Scribe is still writing this book. Your edits are kept on screen and will be saved once it finishes.",
      retry: true,
      halt: false,
    };
  }
  if (status === 413) {
    return { message: "This chapter is too long to save. Split it in two.", retry: false, halt: false };
  }
  // Our own "not found" names the chapter; a bare 404 is the sign-in check
  // in front of every API route turning away an expired session.
  if (status === 404 && code === "not_found") {
    return {
      message: "This chapter no longer exists. Your text is still on screen — copy it before leaving.",
      retry: false,
      halt: true,
    };
  }
  if (status === 401 || status === 404) {
    return {
      message: "You have been signed out. Sign in again in another tab: your text stays here and saves as soon as you are back.",
      retry: true,
      halt: false,
    };
  }
  if (status === null) {
    return {
      message: "Could not reach the server. Your text is safe on screen; trying again shortly.",
      retry: true,
      halt: false,
    };
  }
  if (status >= 500 || status === 429) {
    return { message: "Could not save. Your text is safe on screen; trying again shortly.", retry: true, halt: false };
  }
  return { message: "Could not save. Your text is safe on screen; saving again at your next pause.", retry: false, halt: false };
}

/**
 * Everything this tab knows about saving ONE chapter. It lives outside the
 * editor on purpose: the editor is torn down on every chapter switch (and
 * when the studio re-renders with newer data), but a save still running, a
 * failed one waiting to be retried, and the text it carries must outlive it.
 * Coming back to the chapter picks all of that up again.
 */
type ChapterSync = {
  bookId: string;
  chapterId: string;
  url: string;
  /** The chapter version on the server that the next save builds on. */
  version: string | null;
  /** The last text the server accepted from this tab. */
  confirmed: string | null;
  /** The newest text the server has not accepted yet; null when all is saved. */
  pending: string | null;
  /** SHA-256 of each text sent since `version` that was never confirmed. One
      may have landed with its answer lost; the server then recognises the
      chapter's new text as this tab's own instead of calling it a conflict. */
  unconfirmed: string[];
  /** The save running now. Never more than one per chapter, so an older
      text can never land after a newer one. */
  running: Promise<void> | null;
  /** The debounce or the retry, whichever comes next. */
  timer: number | undefined;
  failures: number;
  halted: boolean;
  state: SaveState;
  listeners: Set<() => void>;
};

const syncs = new Map<string, ChapterSync>();
/* Called with what each save confirmed, so the studio stays in step. */
const savedListeners = new Map<string, (body: string, version: string | null) => void>();
let keepaliveBytes = 0;
let unloadWatched = false;

function isNewer(a: string | null, b: string | null): boolean {
  if (!a) return false;
  if (!b) return true;
  return Date.parse(a) > Date.parse(b);
}

function syncFor(bookId: string, chapterId: string, version: string | null): ChapterSync {
  const existing = syncs.get(chapterId);
  if (existing) return existing;
  const created: ChapterSync = {
    bookId,
    chapterId,
    url: `/api/books/${bookId}/chapters/${chapterId}`,
    version,
    confirmed: null,
    pending: null,
    unconfirmed: [],
    running: null,
    timer: undefined,
    failures: 0,
    halted: false,
    state: IDLE,
    listeners: new Set(),
  };
  // Rendered on the server too: only the browser keeps state between pages.
  if (typeof window !== "undefined") {
    syncs.set(chapterId, created);
    watchUnload();
  }
  return created;
}

/**
 * The text a new editor for this chapter opens with. Its saves build on
 * `sync.version`, so that must always be the version this text came from:
 * then a save can only land over the text the author actually saw.
 */
function openingText(sync: ChapterSync, markdown: string, version: string | null): string {
  // Typed but not saved yet (a failed save, or one still running).
  if (sync.pending !== null) return sync.pending;
  // Saved from this tab, newer than the page (Back/Forward shows the page as first loaded).
  if (sync.confirmed !== null && isNewer(sync.version, version)) return sync.confirmed;
  // The page's copy, and the page's version: if that copy is out of date,
  // the first save is refused as a conflict instead of erasing the newer text.
  if (!sync.running && sync.version !== version) {
    sync.version = version;
    sync.confirmed = null;
    sync.unconfirmed = [];
  }
  return markdown;
}

/* Leaving the page with text the server has not accepted: warn. Kept for
   the page's whole life, because a chapter's retries go on after its
   editor is gone (another chapter, the Cover tab). */
function watchUnload() {
  if (unloadWatched) return;
  unloadWatched = true;
  window.addEventListener("beforeunload", (event) => {
    for (const sync of syncs.values()) {
      if (sync.pending !== null) {
        event.preventDefault();
        return;
      }
    }
  });
}

function setSyncState(sync: ChapterSync, state: SaveState) {
  sync.state = state;
  for (const listener of sync.listeners) listener();
}

function noteEdit(sync: ChapterSync, text: string) {
  sync.pending = text;
  if (sync.halted) return;
  window.clearTimeout(sync.timer);
  sync.timer = window.setTimeout(() => void startSaving(sync), SAVE_DEBOUNCE_MS);
}

/** Sends what is pending now, or joins the save already running. */
function startSaving(sync: ChapterSync): Promise<void> {
  window.clearTimeout(sync.timer);
  sync.timer = undefined;
  if (!sync.running) {
    const run: Promise<void> = saveLoop(sync).finally(() => {
      if (sync.running === run) sync.running = null;
    });
    sync.running = run;
  }
  return sync.running;
}

/* One request at a time; text typed while it runs goes in the next one. */
async function saveLoop(sync: ChapterSync): Promise<void> {
  while (sync.pending !== null && !sync.halted) {
    const body = sync.pending;
    setSyncState(sync, { kind: "saving" });
    const result = await send(sync, body);
    if (result.ok) {
      sync.version = result.version ?? sync.version;
      sync.confirmed = body;
      sync.unconfirmed = [];
      sync.failures = 0;
      if (sync.pending === body) sync.pending = null;
      savedListeners.get(sync.chapterId)?.(body, sync.version);
      if (sync.pending === null) setSyncState(sync, { kind: "saved", at: result.at });
      continue;
    }
    /* No confirmation, which is not proof it was not saved: remember the
       text, so the next save can show the server it was ours. */
    const sent = await digestOf(body);
    if (sent && !sync.unconfirmed.includes(sent)) {
      sync.unconfirmed = [...sync.unconfirmed, sent].slice(-SENT_HASHES_MAX);
    }
    setSyncState(sync, { kind: "error", message: result.failure.message });
    if (result.failure.halt) {
      sync.halted = true;
    } else if (result.failure.retry) {
      const delay = RETRY_DELAYS_MS[Math.min(sync.failures, RETRY_DELAYS_MS.length - 1)];
      sync.failures += 1;
      window.clearTimeout(sync.timer);
      sync.timer = window.setTimeout(() => void startSaving(sync), delay);
    }
    return;
  }
}

/** Hex SHA-256 of the text, as the chapter route computes it; null where the browser has no Web Crypto. */
async function digestOf(text: string): Promise<string | null> {
  try {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    // Web Crypto exists only on https and localhost: the save simply goes without it.
    return null;
  }
}

async function send(
  sync: ChapterSync,
  body: string,
): Promise<{ ok: true; version: string | null; at: Date } | { ok: false; failure: Failure }> {
  const payload = JSON.stringify(
    sync.version
      ? {
          body,
          baseUpdatedAt: sync.version,
          ...(sync.unconfirmed.length > 0 ? { sentSinceBase: sync.unconfirmed } : {}),
        }
      : { body },
  );
  /* keepalive lets a save finish when the tab is closed or reloaded, but
     only within the browser's shared budget; past it the request would be
     refused outright, so it goes out as a plain request instead. */
  const bytes = new TextEncoder().encode(payload).length;
  const keepalive = keepaliveBytes + bytes <= KEEPALIVE_BUDGET_BYTES;
  if (keepalive) keepaliveBytes += bytes;

  type Reply = { updatedAt?: string; error?: string };
  let status: number | null = null;
  let json: Reply | null = null;
  try {
    const res = await fetch(sync.url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive,
    });
    status = res.status;
    json = (await res.json().catch(() => null)) as Reply | null;
  } catch {
    status = null;
  } finally {
    if (keepalive) keepaliveBytes -= bytes;
  }

  if (status === 200) {
    const version = json?.updatedAt ?? null;
    return { ok: true, version, at: version ? new Date(version) : new Date() };
  }
  return { ok: false, failure: failureFor(status, json?.error) };
}

/** True while any chapter of this book holds text the server has not accepted. */
export function hasUnsavedChapters(bookId: string): boolean {
  for (const sync of syncs.values()) {
    if (sync.bookId === bookId && sync.pending !== null) return true;
  }
  return false;
}

/**
 * The newest version of a chapter this tab knows of: the one its last
 * confirmed save returned, or `known` (the page's copy) when that is newer.
 * Read right after flushChapterSaves, it is the version a request that
 * must build on the saved text (a regeneration, a switch back) sends.
 */
export function latestChapterVersion(chapterId: string, known: string | null): string | null {
  const saved = syncs.get(chapterId)?.version ?? null;
  return isNewer(saved, known) ? saved : known;
}

/**
 * Sends every chapter of this book that has unsaved text, now, and waits for
 * the answers (at most `timeoutMs`). "saved" means everything typed is on
 * the server, so a page that reads the chapters will show it.
 */
export async function flushChapterSaves(
  bookId: string,
  timeoutMs = 10_000,
): Promise<"saved" | "failed" | "timeout"> {
  const runs: Promise<void>[] = [];
  for (const sync of syncs.values()) {
    if (sync.bookId === bookId && sync.pending !== null && !sync.halted) runs.push(startSaving(sync));
  }
  if (runs.length > 0) {
    let timer: number | undefined;
    const outcome = await Promise.race([
      Promise.all(runs).then(() => "done" as const),
      new Promise<"timeout">((resolve) => {
        timer = window.setTimeout(() => resolve("timeout"), timeoutMs);
      }),
    ]);
    window.clearTimeout(timer);
    if (outcome === "timeout") return "timeout";
  }
  return hasUnsavedChapters(bookId) ? "failed" : "saved";
}

/**
 * Rich-text editor for ONE chapter. Markdown in, markdown out: the chapter
 * body in the database stays markdown, and the editor never sees more than
 * the active chapter.
 *
 * Saves 2s after the last keystroke, one request at a time, and only over
 * the version it started from. A failed save keeps the text on screen and
 * is sent again on its own; switching chapter and coming back shows the text
 * as typed, saved or not — nothing typed is ever thrown away.
 */
export function ChapterEditor({
  bookId,
  chapterId,
  markdown,
  version,
  onSaved,
  onDraft,
  readOnly = false,
}: {
  bookId: string;
  chapterId: string;
  markdown: string;
  /** The chapter's updated_at that `markdown` comes from. */
  version: string | null;
  /** Called with the markdown (and version) the server accepted, so the parent stays in step. */
  onSaved: (chapterId: string, markdown: string, version: string | null) => void;
  /** Called on every edit with the current markdown, for a live preview. */
  onDraft?: (chapterId: string, markdown: string) => void;
  /** Shown but not editable: Scribe is rewriting this chapter or the book. */
  readOnly?: boolean;
}) {
  const [{ sync, startText }] = useState(() => {
    const record = syncFor(bookId, chapterId, version);
    return { sync: record, startText: openingText(record, markdown, version) };
  });

  const subscribe = useCallback(
    (notify: () => void) => {
      sync.listeners.add(notify);
      return () => {
        sync.listeners.delete(notify);
      };
    },
    [sync],
  );
  const saveState = useSyncExternalStore(
    subscribe,
    () => sync.state,
    () => IDLE,
  );

  const editor = useEditor(
    {
      extensions: chapterExtensions(),
      content: startText,
      contentType: "markdown",
      editable: !readOnly,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          class:
            "ebook-prose font-book min-h-[50vh] text-[15px] leading-relaxed text-foreground/90 outline-none",
          "aria-label": "Chapter text",
        },
      },
      onCreate: ({ editor: created }) => applyFaithfulTextEncoding(created),
      onUpdate: ({ editor: current, transaction }) => {
        if (!transaction.docChanged) return;
        const text = current.getMarkdown();
        noteEdit(sync, text);
        onDraft?.(chapterId, text);
      },
    },
    // Rebuilt when the chapter changes: never more than one chapter loaded.
    [chapterId],
  );

  /* The studio hears about every confirmed save, even one that lands after
     this editor is gone. */
  useEffect(() => {
    savedListeners.set(chapterId, (body, saved) => onSaved(chapterId, body, saved));
  }, [chapterId, onSaved]);

  useEffect(() => {
    // Back on a chapter whose save failed: try again now, not at the next timer.
    if (sync.pending !== null && !sync.halted && !sync.running) void startSaving(sync);
    return () => {
      // Chapter switch: send what is pending right away instead of after the pause.
      if (sync.pending !== null && !sync.halted) void startSaving(sync);
    };
  }, [sync]);

  useEffect(() => {
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  const active = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            h2: e.isActive("heading", { level: 2 }),
            h3: e.isActive("heading", { level: 3 }),
            bullet: e.isActive("bulletList"),
            ordered: e.isActive("orderedList"),
            quote: e.isActive("blockquote"),
          }
        : null,
  });

  if (!editor) return null;

  const tools = [
    { label: "Bold", icon: Bold, on: active?.bold, run: () => editor.chain().focus().toggleBold().run() },
    { label: "Italic", icon: Italic, on: active?.italic, run: () => editor.chain().focus().toggleItalic().run() },
    { label: "Heading 2", icon: Heading2, on: active?.h2, run: () => editor.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: "Heading 3", icon: Heading3, on: active?.h3, run: () => editor.chain().focus().toggleHeading({ level: 3 }).run() },
    { label: "Bullet list", icon: List, on: active?.bullet, run: () => editor.chain().focus().toggleBulletList().run() },
    { label: "Numbered list", icon: ListOrdered, on: active?.ordered, run: () => editor.chain().focus().toggleOrderedList().run() },
    { label: "Quote", icon: Quote, on: active?.quote, run: () => editor.chain().focus().toggleBlockquote().run() },
  ];

  return (
    <div aria-busy={readOnly || undefined} className={cn(readOnly && "opacity-60")}>
      <div hidden={readOnly} className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/95 px-2 py-1.5 backdrop-blur">
        <div role="toolbar" aria-label="Formatting" className="flex flex-wrap gap-0.5">
          {tools.map((tool) => (
            <button
              key={tool.label}
              type="button"
              aria-label={tool.label}
              aria-pressed={tool.on}
              onMouseDown={(event) => event.preventDefault()}
              onClick={tool.run}
              className={cn(
                "inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                tool.on && "bg-primary-soft text-primary-strong",
              )}
            >
              <tool.icon className="size-4" aria-hidden="true" />
            </button>
          ))}
        </div>
        <SaveIndicator state={saveState} />
      </div>

      <div className="mt-5">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state.kind === "idle") return null;
  if (state.kind === "saving") {
    return <span className="text-xs text-muted-foreground">Saving…</span>;
  }
  if (state.kind === "saved") {
    return (
      <span className="text-xs text-muted-foreground">
        Saved{" "}
        {state.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </span>
    );
  }
  return (
    <span role="alert" className="max-w-md text-xs text-destructive">
      {state.message}
    </span>
  );
}
