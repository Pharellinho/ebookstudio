"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Download,
  Folder as FolderIcon,
  ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { UpgradePanel } from "@/components/app/upgrade-panel";
import { BookCardActions } from "@/components/app/book-card-actions";
import { ColoringPages, type ColoringPageView, type ColoringPagesControls } from "@/components/app/coloring-pages";
import { CoverStudio, type CoverState } from "@/components/app/cover-studio";
import { ColoringReader } from "@/components/book/coloring-reader";
import { PrintOrderCard } from "@/components/app/print-order-card";
import {
  MAX_COLORING_PAGES,
  MIN_COLORING_PAGES,
  PAGE_SIZES,
  ageBandLabel,
  lineStyleLabel,
  type ColoringSettings,
} from "@/lib/coloring";
import { cn } from "@/lib/cn";

type Scene = { scene: string; detail: string };

const SAVE_DELAY_MS = 1200;
/* Browsers refuse a keepalive request past 64 KB in flight. */
const KEEPALIVE_MAX_BYTES = 60_000;

/* A plan as the server stores it (it trims every line), to compare plans. */
function planKey(scenes: Scene[]): string {
  return JSON.stringify(scenes.map((scene) => [scene.scene.trim(), scene.detail.trim()]));
}

/* The plan a tab left with before the server confirmed it, and the plans
   the server could hold that came from this tab (see the arrival effect). */
type Draft = { scenes: Scene[]; bases: string[] };

function draftKey(bookId: string) {
  return `coloring-plan-draft:${bookId}`;
}

function writeDraft(bookId: string, draft: Draft | null) {
  try {
    if (draft) window.sessionStorage.setItem(draftKey(bookId), JSON.stringify(draft));
    else window.sessionStorage.removeItem(draftKey(bookId));
  } catch {
    // Storage blocked or full: the keepalive save still goes.
  }
}

/* Read once, then forgotten: a draft only ever answers the very next visit. */
function takeDraft(bookId: string): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(bookId));
    if (!raw) return null;
    window.sessionStorage.removeItem(draftKey(bookId));
    const value = JSON.parse(raw) as { scenes?: unknown; bases?: unknown } | null;
    if (!Array.isArray(value?.scenes) || !Array.isArray(value?.bases)) return null;
    const scenes = value.scenes.filter(
      (item): item is Scene =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as Scene).scene === "string" &&
        typeof (item as Scene).detail === "string",
    );
    if (scenes.length !== value.scenes.length) return null;
    if (scenes.length < MIN_COLORING_PAGES || scenes.length > MAX_COLORING_PAGES) return null;
    return {
      scenes: scenes.map(({ scene, detail }) => ({ scene, detail })),
      bases: value.bases.filter((base): base is string => typeof base === "string"),
    };
  } catch {
    return null;
  }
}

/**
 * The plan of a coloring book: one line per page, editable, saved on its
 * own. A page can be rethought, removed or added; the drawing step comes
 * after and reads this list.
 */
export function ColoringPlan({
  bookId,
  title,
  subtitle,
  author,
  settings,
  scenes: initial,
  pages: initialPages,
  canExport,
  cover,
}: {
  bookId: string;
  title: string;
  subtitle: string;
  author: string;
  settings: ColoringSettings | null;
  scenes: Scene[];
  /** The drawn (or drawing) pages; empty until the author starts drawing. */
  pages: ColoringPageView[];
  /** False on the free plan: drawing and the pack come with a plan. */
  canExport: boolean;
  cover: CoverState;
}) {
  const [scenes, setScenes] = useState<Scene[]>(initial);
  /* Once pages exist the drawing grid is the main view and the plan folds up. */
  const [pages, setPages] = useState<ColoringPageView[]>(initialPages);
  /* The grid, once mounted, takes synced rows through this instead of being
     rebuilt: a rebuilt grid restarted paid drawing after a Stop. */
  const gridRef = useRef<ColoringPagesControls | null>(null);
  const [planOpen, setPlanOpen] = useState(initialPages.length === 0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const drawing = pages.length > 0;
  /* Worked out from the pages every time, as the server's pack does: every
     page drawn. A page whose line changed since keeps its picture and its
     "Plan changed" mark, and is flagged below instead of hiding the pack: a
     page with no redraw left could never lose that mark, and the book could
     never be downloaded again. */
  const allReady = pages.length > 0 && pages.every((page) => page.status === "ready" && page.image_path);
  const changedPages = pages.filter((page) => page.stale).length;
  const [blankVersos, setBlankVersos] = useState(Boolean(settings?.blankVersos));
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [readerKey, setReaderKey] = useState(0);
  const chosenCoverUrl = cover.candidates.find((item) => item.path === cover.chosen)?.url ?? null;
  const [coverUrl, setCoverUrl] = useState<string | null>(chosenCoverUrl);
  /* Picture links (cover and pages) are signed for ten minutes: a page left
     open longer, or a cover picked from links signed at load, shows broken
     pictures in the reader. When one breaks, ask the server for every
     picture signed again: the chosen cover, and each drawn page (kept by
     its file, so a page redrawn since keeps its own new link). One request
     at a time and at most one every 20 seconds, so a missing file cannot
     loop, while a tab left open for hours still recovers every time. */
  const [freshPageUrls, setFreshPageUrls] = useState<Record<string, string>>({});
  const lastLinkRefresh = useRef(0);
  const linksInFlight = useRef(false);
  /* Bumped by each cover pick: a refresh read before the pick must not put
     the previous cover back in the reader. */
  const coverPicks = useRef(0);
  const followChosenCover = useCallback((url: string) => {
    coverPicks.current += 1;
    setCoverUrl(url);
  }, []);
  const refreshLinks = useCallback(() => {
    const now = Date.now();
    if (linksInFlight.current || now - lastLinkRefresh.current < 20_000) return;
    linksInFlight.current = true;
    lastLinkRefresh.current = now;
    const picksBefore = coverPicks.current;
    const read = (path: string) =>
      fetch(path, { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
    void Promise.all([read(`/api/books/${bookId}/cover`), read(`/api/books/${bookId}/pages`)])
      .then(([covers, drawn]) => {
        const cover = covers as { candidates?: { path: string; url: string | null }[]; chosen?: string | null } | null;
        const url = cover?.candidates?.find((item) => item.path === cover.chosen)?.url ?? null;
        if (url && coverPicks.current === picksBefore) setCoverUrl(url);
        const rows = (drawn as { pages?: { image_path: string | null; url: string | null }[] } | null)?.pages ?? [];
        const fresh: Record<string, string> = {};
        for (const row of rows) if (row.image_path && row.url) fresh[row.image_path] = row.url;
        if (Object.keys(fresh).length > 0) setFreshPageUrls((prev) => ({ ...prev, ...fresh }));
      })
      .finally(() => {
        linksInFlight.current = false;
      });
  }, [bookId]);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const [refreshing, setRefreshing] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  /* An edit no request has carried yet: waiting for its debounce, or for
     its turn in the queue behind a slow save and sync. Sent on leaving,
     never dropped. Cleared only when a request actually takes the list. */
  const dirty = useRef(false);
  /* What the debounced save should send: always the newest list. */
  const latest = useRef(scenes);
  useEffect(() => {
    latest.current = scenes;
  }, [scenes]);
  /* The plan the server is known to hold, and the ones sent but not yet
     answered. A reload compares the server's plan with these to tell an
     edit of this tab that arrived late from someone else's newer edit. */
  const confirmed = useRef(planKey(initial));
  const unanswered = useRef(new Set<string>());

  /* Saves and syncs run one after the other: two saves in flight could land
     in the wrong order, and two syncs would move the same rows at once. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.current.then(work);
    queue.current = run.catch(() => undefined);
    return run;
  }

  /* Save shortly after the last keystroke, as the chapter editor does. */
  function scheduleSave() {
    setSaveState("pending");
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
  }

  /* A page with no title is refused by the server; say so instead of a
     bare "Could not save", and never draw from the older saved plan. */
  const missingTitle = scenes.some((scene) => !scene.scene.trim());

  function save(): Promise<boolean> {
    window.clearTimeout(timer.current);
    return enqueue(() => saveNow(false));
  }

  /* `leaving`: the page is going away (tab closed or reloaded, another page
     of the app). The request goes at once, outside the queue, which may
     never get to it, and with keepalive so it outlives the page; the rows
     are synced afterwards in the queue's own order, if the page is still
     there to ask. */
  async function saveNow(leaving: boolean): Promise<boolean> {
    // Nothing new since the last request: a save queued twice, or a save already sent on leaving.
    if (!dirty.current && !leaving) return true;
    if (latest.current.some((scene) => !scene.scene.trim())) {
      setSaveState("error");
      return false;
    }
    dirty.current = false;
    const sent = latest.current;
    const key = planKey(sent);
    unanswered.current.add(key);
    setSaveState("saving");
    try {
      const body = JSON.stringify({
        outline: {
          title,
          subtitle,
          chapters: sent.map((scene) => ({ title: scene.scene, summary: scene.detail })),
        },
      });
      const res = await fetch(`/api/books/${bookId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: leaving && new Blob([body]).size <= KEEPALIVE_MAX_BYTES,
      });
      if (res.ok) confirmed.current = key;
      // A refused save is still owed: the next save, or leaving, sends it again.
      else dirty.current = true;
      setSaveState(res.ok ? (dirty.current ? "pending" : "saved") : "error");
      if (res.ok && sent.length > 0 && drawingRef.current) {
        if (leaving) void enqueue(syncPages);
        else await syncPages();
      }
      return res.ok;
    } catch {
      dirty.current = true;
      setSaveState("error");
      return false;
    } finally {
      unanswered.current.delete(key);
    }
  }

  /* Resolves once nothing is waiting: an edit still in its debounce is sent
     now, and every save and sync queued meanwhile has run. The grid waits
     for it before drawing, so it never pays for a picture of a line the
     plan is about to change, or of a page about to be removed. False when
     the last sync failed: the rows may still hold lines the plan dropped. */
  async function settle(): Promise<boolean> {
    if (dirty.current) void save();
    let tail: Promise<unknown>;
    do {
      tail = queue.current;
      await tail;
    } while (tail !== queue.current);
    return !syncFailed.current;
  }

  const drawingRef = useRef(drawing);
  useEffect(() => {
    drawingRef.current = drawing;
  }, [drawing]);

  /* Rows follow the plan: new lines get a page, removed lines lose theirs,
     changed lines mark theirs as needing a redraw. The grid merges them in
     place, so a running queue sees new pages and a stopped one stays put. */
  const syncFailed = useRef(false);
  async function syncPages(): Promise<boolean> {
    const res = await fetch(`/api/books/${bookId}/pages`, { method: "POST" }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { pages?: ColoringPageView[]; error?: string } | null;
    if (!res?.ok || !json?.pages) {
      syncFailed.current = true;
      setStartError(
        json?.error === "pages_table_missing"
          ? "The pages table is missing in the database (migration 0013)."
          : "Could not prepare the pages. Try again in a moment.",
      );
      return false;
    }
    syncFailed.current = false;
    setStartError(null);
    if (gridRef.current) gridRef.current.merge(json.pages);
    else setPages(json.pages);
    return true;
  }

  async function startDrawing() {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    window.clearTimeout(timer.current);
    if (saveState !== "saved" && !(await save())) {
      setStarting(false);
      setStartError(
        missingTitle
          ? "Every page needs a title before drawing starts."
          : "Your latest changes could not be saved. Try again in a moment.",
      );
      return;
    }
    const ok = await enqueue(syncPages);
    setStarting(false);
    if (ok) {
      setPlanOpen(false);
      /* The welcome cover, drawn alongside the pages, from the plan alone.
         Free of the three-run cap; its failure changes nothing here. */
      if (!coverUrl) {
        void fetch(`/api/books/${bookId}/cover/welcome`, { method: "POST" })
          .then((res) => res.json())
          .then((json: { candidate?: { url?: string | null } }) => {
            if (json.candidate?.url) setCoverUrl(json.candidate.url);
          })
          .catch(() => undefined);
      }
    }
  }

  /* The blank-verso choice lives with the book's settings. */
  async function toggleBlankVersos(next: boolean) {
    if (!settings) return;
    setBlankVersos(next);
    setReaderKey((key) => key + 1);
    await fetch(`/api/books/${bookId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: { ...settings, blankVersos: next } }),
    }).catch(() => undefined);
  }

  async function downloadPack() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const res = await fetch(`/api/books/${bookId}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "pack" }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(json?.error ?? "pack_failed");
      }
      /* The server answers with a short-lived link to the file in storage
         (too big for a function response); the link itself downloads it. */
      const json = (await res.json().catch(() => null)) as { url?: string; pages?: number | null } | null;
      if (!json?.url) throw new Error("pack_failed");
      const link = document.createElement("a");
      link.href = json.url;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      setExportError(
        code === "pages_not_ready"
          ? "Every page must be drawn before the pack can be made."
          : code === "upgrade_required"
            ? "The coloring pack comes with a plan. Upgrade to download it."
            : code === "rate_limited"
              ? "You've reached 5 exports this hour. Try again in an hour."
              : "The pack could not be produced. Try again in a moment.",
      );
    } finally {
      setExporting(false);
    }
  }

  /* Leaving the page used to drop the last edit. Now, on leaving:
     - an edit no request has carried yet is sent at once, with keepalive,
       even when a save queued behind a slow sync was meant to carry it;
     - a plan the server has not confirmed is also kept in this tab's
       sessionStorage. A reload sends its request before the keepalive save
       is done, so the reloaded page can be rendered from the older plan;
       it then finds the newer one here (see the arrival effect below).
     `beforeunload` comes before a reload's request; `pagehide` only after
     the new page has been rendered, but it is the one mobile browsers
     fire. Leaving for another page of the app runs the cleanup. */
  useEffect(() => {
    const leave = () => {
      const unconfirmed = planKey(latest.current) !== confirmed.current;
      writeDraft(
        bookId,
        unconfirmed ? { scenes: latest.current, bases: [confirmed.current, ...unanswered.current] } : null,
      );
      if (!dirty.current) return;
      window.clearTimeout(timer.current);
      void saveNow(true);
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
      leave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* On arrival:
     - a plan this tab had not seen saved when it left comes back, but only
       if the server still holds a plan this tab knew (its own older one).
       Anything else means another tab saved since, and the server wins;
     - otherwise, rows that do not match the saved plan (the tab closed
       before its sync ran) are synced once.
     The grid waits for both before drawing (`settle`). */
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    const draft = takeDraft(bookId);
    const server = planKey(initial);
    const rowsBehind =
      initialPages.length > 0 &&
      (initialPages.length !== initial.length ||
        initialPages.some((page, index) => page.scene !== initial[index].scene || page.detail !== initial[index].detail));
    if (draft && planKey(draft.scenes) !== server && draft.bases.includes(server)) {
      // Through the queue, so the grid's first run waits for this plan and its sync.
      void enqueue(async () => {
        latest.current = draft.scenes;
        setScenes(draft.scenes);
        dirty.current = true;
        const saved = await saveNow(false);
        // Not saved (a page left without a title): the rows still follow the saved plan.
        if (!saved && rowsBehind) await syncPages();
        return saved;
      });
      return;
    }
    if (rowsBehind) void enqueue(syncPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update(index: number, patch: Partial<Scene>) {
    setScenes((prev) => prev.map((scene, i) => (i === index ? { ...scene, ...patch } : scene)));
    scheduleSave();
  }

  function remove(index: number) {
    if (scenes.length <= MIN_COLORING_PAGES) return;
    setScenes((prev) => prev.filter((_, i) => i !== index));
    scheduleSave();
  }

  /* A fresh idea for one page, or one more page, from the same planner,
     told what already exists so it never repeats a scene. */
  async function fresh(count: number): Promise<Scene[] | null> {
    if (!settings) return null;
    setError(null);
    const res = await fetch("/api/coloring/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bookId,
        settings,
        title,
        count,
      }),
    });
    const json = (await res.json().catch(() => null)) as { scenes?: Scene[]; error?: string } | null;
    if (!res.ok || !json?.scenes?.length) {
      setError(
        json?.error === "rate_limited"
          ? "You've asked for a lot of pages this hour. Give it a little while."
          : "No new page came back. Try again in a moment.",
      );
      return null;
    }
    return json.scenes;
  }

  async function rethink(index: number) {
    if (refreshing != null) return;
    setRefreshing(index);
    const made = await fresh(1);
    setRefreshing(null);
    if (made) update(index, made[0]);
  }

  async function addPage() {
    if (adding || scenes.length >= MAX_COLORING_PAGES) return;
    setAdding(true);
    const made = await fresh(1);
    setAdding(false);
    if (made) {
      setScenes((prev) => [...prev, made[0]]);
      scheduleSave();
    }
  }

  const size = PAGE_SIZES.find((item) => item.id === settings?.pageSize) ?? PAGE_SIZES[0];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Coloring book · plan</p>
          <h1 className="mt-1 font-display text-3xl font-extrabold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-2 text-muted-foreground">{subtitle}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
            {settings ? (
              <>
                <span className="rounded-full bg-muted px-3 py-1">Ages {ageBandLabel(settings.ageBand)}</span>
                <span className="rounded-full bg-muted px-3 py-1">{lineStyleLabel(settings.lineStyle)}</span>
                <span className="rounded-full bg-muted px-3 py-1">{size.label}</span>
              </>
            ) : null}
            <span className="rounded-full bg-muted px-3 py-1">{scenes.length} pages</span>
            {author ? <span className="rounded-full bg-muted px-3 py-1">by {author}</span> : null}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Link href="/books" className="text-sm font-semibold text-primary underline-offset-4 hover:underline">
            ← My eBooks
          </Link>
          {/* Coloring books are paid in credits. A drawn page or a cover means
              something was made, and those credits stay spent. */}
          <BookCardActions
            bookId={bookId}
            title={title}
            redirectTo="/books"
            note={
              pages.some((page) => page.image_path) || cover.candidates.length > 0 || cover.chosen
                ? "credits-spent"
                : "credits-if-made"
            }
          />
        </div>
      </div>

      {drawing && startError ? (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-background px-4 py-3 text-sm text-destructive">
          {startError}
        </p>
      ) : null}

      {drawing ? (
        <ColoringPages
          bookId={bookId}
          initial={pages}
          onPagesChange={setPages}
          controlsRef={gridRef}
          beforeStart={settle}
        />
      ) : null}

      {drawing ? (
        <section className="rounded-2xl border-2 border-foreground bg-background p-5 shadow-sm sm:p-6">
          <h2 className="font-display text-xl font-bold">Cover</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            A first cover is drawn while the pages are; three more per run if you want to choose.
          </p>
          <div className="mt-5">
            <CoverStudio bookId={bookId} title={title} initial={cover} pro={canExport} onChosenUrl={followChosenCover} />
          </div>
        </section>
      ) : null}

      {drawing && allReady ? (
        <>
          <section className="rounded-2xl border-2 border-foreground bg-background p-4 shadow-sm sm:p-6 lg:p-8">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-bold">Read it</h2>
                <p className="mt-1 text-xs text-muted-foreground">Drag a page edge or use the arrows.</p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={blankVersos}
                  onChange={(event) => void toggleBlankVersos(event.target.checked)}
                  className="size-4 accent-[var(--color-primary)]"
                />
                Blank page behind every picture (for markers)
              </label>
            </div>
            <ColoringReader
              key={readerKey}
              title={title}
              subtitle={subtitle || null}
              author={author}
              coverUrl={coverUrl}
              onPictureError={refreshLinks}
              pages={pages.map((page) => ({
                position: page.position,
                scene: page.scene,
                url: (page.image_path && freshPageUrls[page.image_path]) || page.url,
              }))}
              blankVersos={blankVersos}
            />
          </section>

          {!canExport ? (
            <UpgradePanel
              title="Download your coloring pack"
              body="The pack — KDP paperback interior and print cover, printable PDF, every page as PNG, and a READ-ME that says what goes to which store — comes with a plan."
            />
          ) : null}

          <section className={cn("rounded-2xl border-2 border-dashed border-primary/50 bg-primary-soft/50 p-6", !canExport && "hidden")}>
            <p className="text-[10px] font-bold uppercase tracking-wide text-primary-strong">Next step</p>
            <p className="mt-1 font-display text-lg font-semibold">Download your coloring pack</p>
            <p className="mt-2 text-sm text-muted-foreground">
              One download, every file once. A READ-ME inside says what to upload to which store.
            </p>
            <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
              {[
                { name: "Amazon KDP", files: "Paperback interior and print cover PDFs", Icon: FolderIcon },
                {
                  name: "Printables",
                  files: "For Etsy, Gumroad or your own site: printable PDF, every page as PNG",
                  Icon: FolderIcon,
                },
                { name: "Cover", files: "The front cover as an image, for every store listing", Icon: ImageIcon },
              ].map((folder) => (
                <li key={folder.name} className="flex items-start gap-2.5 rounded-xl border border-border bg-background px-3.5 py-2.5">
                  <folder.Icon className="mt-0.5 size-4 shrink-0 text-primary-strong" aria-hidden="true" />
                  <span>
                    <span className="font-semibold">{folder.name}</span>
                    <span className="block text-xs text-muted-foreground">{folder.files}</span>
                  </span>
                </li>
              ))}
            </ul>
            {changedPages > 0 ? (
              <p className="mt-3 flex items-start gap-1.5 text-xs font-semibold text-primary-strong">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                {changedPages === 1
                  ? "One page still shows a picture drawn before its line changed (marked “Plan changed” above). Redraw it first, or download the pack as it is."
                  : `${changedPages} pages still show a picture drawn before their line changed (marked “Plan changed” above). Redraw them first, or download the pack as it is.`}
              </p>
            ) : null}
            <p className="mt-3 text-xs text-muted-foreground">
              {pages.length + (blankVersos ? pages.length : 0) + 2 >= 24
                ? `${pages.length + (blankVersos ? pages.length : 0) + 2} interior pages: the paperback interior for KDP is included.`
                : `KDP prints books of 24 pages or more; this interior would have ${pages.length + (blankVersos ? pages.length : 0) + 2}. Add pictures or turn on the blank pages to reach it; the printable files are all there.`}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => void downloadPack()}
                disabled={exporting}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
              >
                {exporting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
                {exporting ? "Preparing your pack…" : "Download the coloring pack"}
              </button>
            </div>
            {exportError ? (
              <p role="alert" className="mt-3 text-xs text-destructive">
                {exportError}
              </p>
            ) : null}
          </section>

          <PrintOrderCard bookId={bookId} coverKey={coverUrl} />
        </>
      ) : null}

      <div className="rounded-2xl border-2 border-foreground bg-background p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold">
              {drawing ? (
                <button
                  type="button"
                  onClick={() => setPlanOpen((open) => !open)}
                  aria-expanded={planOpen}
                  className="inline-flex cursor-pointer items-center gap-2"
                >
                  The plan
                  <ChevronDown className={cn("size-4 transition-transform", planOpen && "rotate-180")} aria-hidden="true" />
                </button>
              ) : (
                "One scene per page"
              )}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {drawing
                ? "Change a line and its page is marked for a redraw."
                : "Edit any line, rethink a page, add or remove pages. Changes save on their own."}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            {saveState === "saving" || saveState === "pending" ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : saveState === "saved" ? (
              <Check className="size-3.5 text-emerald-700" aria-hidden="true" />
            ) : null}
            {saveState === "saved"
              ? "Saved"
              : saveState === "error"
                ? missingTitle
                  ? "Give every page a title to save"
                  : "Could not save"
                : "Saving…"}
          </span>
        </div>

        <ol className={cn("mt-5 space-y-3", !planOpen && "hidden")}>
          {scenes.map((scene, index) => (
            <li key={index} className="rounded-xl border border-border bg-surface p-3 sm:p-4">
              <div className="flex items-start gap-3">
                <span className="mt-1.5 w-7 shrink-0 text-right font-display text-sm font-bold tabular-nums text-primary-strong">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-2">
                  <input
                    value={scene.scene}
                    maxLength={120}
                    aria-label={`Page ${index + 1} scene`}
                    onChange={(event) => update(index, { scene: event.target.value })}
                    className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 font-display text-base font-bold outline-none hover:border-border focus:border-primary"
                  />
                  <textarea
                    value={scene.detail}
                    maxLength={400}
                    rows={2}
                    aria-label={`Page ${index + 1} brief`}
                    onChange={(event) => update(index, { detail: event.target.value })}
                    className="w-full resize-none rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm leading-relaxed text-muted-foreground outline-none hover:border-border focus:border-primary focus:text-foreground"
                  />
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <button
                    type="button"
                    title="Rethink this page"
                    aria-label={`Rethink page ${index + 1}`}
                    disabled={refreshing != null || !settings}
                    onClick={() => void rethink(index)}
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground hover:border-primary hover:text-primary-strong disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {refreshing === index ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    title={scenes.length <= MIN_COLORING_PAGES ? `A book keeps at least ${MIN_COLORING_PAGES} pages` : "Remove this page"}
                    aria-label={`Remove page ${index + 1}`}
                    disabled={scenes.length <= MIN_COLORING_PAGES}
                    onClick={() => remove(index)}
                    className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground hover:border-destructive/50 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>

        <div className={cn("mt-4 flex flex-wrap items-center justify-between gap-3", !planOpen && "hidden")}>
          <button
            type="button"
            disabled={adding || scenes.length >= MAX_COLORING_PAGES || !settings}
            onClick={() => void addPage()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {adding ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Plus className="size-3.5" aria-hidden="true" />}
            Add a page
          </button>
          <span className="text-xs text-muted-foreground">
            {scenes.length} of {MAX_COLORING_PAGES} pages at most
          </span>
        </div>
        {error ? (
          <p role="alert" className="mt-3 text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>

      {!drawing ? (
        <div className="rounded-2xl border-2 border-dashed border-primary/50 bg-primary-soft/50 p-6">
          <p className="text-[10px] font-bold uppercase tracking-wide text-primary-strong">Next step</p>
          <p className="mt-1 font-display text-lg font-semibold">Draw the pages</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Every page is drawn from its line above, as clean black outlines on white, {size.label}, ready for
            print. Two pages at a time; a {scenes.length}-page book takes a few minutes. You can leave and
            come back: the drawing resumes where it stopped.
          </p>
          <button
            type="button"
            disabled={starting || !settings}
            onClick={() => void startDrawing()}
            className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
          >
            {starting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Sparkles className="size-4" aria-hidden="true" />}
            Draw the pages
          </button>
          {startError ? (
            <p role="alert" className="mt-3 text-xs text-destructive">
              {startError}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
