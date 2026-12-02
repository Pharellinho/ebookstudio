"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Check, Loader2, RefreshCw, Square, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";

export type ColoringPageView = {
  id: string;
  position: number;
  scene: string;
  detail: string;
  status: "pending" | "drawing" | "ready" | "failed";
  image_path: string | null;
  redraws: number;
  stale: boolean;
  url: string | null;
  /** When the row last changed on the server: tells a late snapshot from a fresh answer. */
  updated_at?: string;
};

/* Two pictures in flight at once: fast enough, gentle on the model's limits. */
const CONCURRENCY = 2;
const REDRAW_CAP = 3;

const ERROR_TEXT: Record<string, string> = {
  page_failed: "The model could not draw this page. Try again.",
  redraw_cap: "This page has been redrawn as many times as allowed.",
  draw_budget: "This book has used all the drawings it includes (every page twice). Keep the pictures you have, or start a new coloring book.",
  rate_limited: "Too many pages this hour. Give it a little while.",
  already_drawing: "This page is already being drawn.",
  openai_not_configured: "The image model isn't connected on this server.",
  no_settings: "This book has no settings; start it again from the brief.",
  upgrade_required: "Drawing pages comes with a plan. See the plans to keep going.",
};

/* Answers that no retry in this session can change: stop the whole queue. */
const STOP_QUEUE = new Set(["draw_budget", "upgrade_required", "rate_limited", "openai_not_configured", "no_settings"]);

/** What the plan can ask of the grid without rebuilding it. */
export type ColoringPagesControls = {
  /** The rows the server holds after a plan edit, in their new order. */
  merge: (rows: ColoringPageView[]) => void;
};

function samePage(a: ColoringPageView, b: ColoringPageView): boolean {
  return (
    a.position === b.position &&
    a.scene === b.scene &&
    a.detail === b.detail &&
    a.status === b.status &&
    a.image_path === b.image_path &&
    a.redraws === b.redraws &&
    a.stale === b.stale &&
    a.url === b.url
  );
}

/* A server row in place of the local one, keeping what only this tab knows.
   The picture URL already loaded stays while the picture is the same: the
   server signs a new URL on every read, and a new URL made every <img>
   download its picture again, the whole book every few seconds. A page
   this tab is drawing keeps its own status until its answer lands, and a
   page whose answer is newer than the snapshot keeps that answer. The
   order and the text always come from the server. */
function fromServer(local: ColoringPageView | undefined, row: ColoringPageView, busy: boolean): ColoringPageView {
  if (!local) return row;
  const localNewer = Boolean(local.updated_at && row.updated_at && local.updated_at > row.updated_at);
  const keep = busy || localNewer;
  const next: ColoringPageView = keep
    ? {
        ...row,
        status: local.status,
        image_path: local.image_path,
        redraws: local.redraws,
        stale: busy ? row.stale : local.stale,
        url: local.url,
        updated_at: localNewer ? local.updated_at : row.updated_at,
      }
    : { ...row, url: row.image_path === local.image_path && local.url ? local.url : row.url };
  return samePage(local, next) ? local : next;
}

/**
 * The pages of a coloring book being drawn: a grid of cards that fill in
 * one by one. The queue runs in the browser, a couple of pages at a time,
 * so a closed tab simply pauses the work; opening the book resumes it.
 */
export function ColoringPages({
  bookId,
  initial,
  onAllReady,
  onPagesChange,
  controlsRef,
  beforeStart,
}: {
  bookId: string;
  initial: ColoringPageView[];
  onAllReady?: () => void;
  /** Every change to the pages, so the reader and the pack see fresh pictures. */
  onPagesChange?: (pages: ColoringPageView[]) => void;
  /** Filled while mounted: the plan hands its synced rows over through it. */
  controlsRef?: RefObject<ColoringPagesControls | null>;
  /** Resolves once the plan has saved and synced what it holds: drawing waits
      for it. False when the rows could not be brought in line with the plan. */
  beforeStart?: () => Promise<boolean>;
}) {
  const [pages, setPages] = useState<ColoringPageView[]>(initial);
  const [running, setRunning] = useState(false);
  /* The guard itself, read at call time: the start on arrival runs from the
     first render's closure, where `running` is always false, and a Resume
     clicked meanwhile would have started a second run beside it. */
  const runningRef = useRef(false);
  const beforeStartRef = useRef(beforeStart);
  useEffect(() => {
    beforeStartRef.current = beforeStart;
  }, [beforeStart]);
  /* Keyed by page id: a page's position moves when a line above it goes. */
  const [errors, setErrors] = useState<Record<string, string>>({});
  const stop = useRef(false);
  const inFlight = useRef(new Set<string>());
  const latest = useRef(pages);
  useEffect(() => {
    latest.current = pages;
  }, [pages]);

  /* A page drawn before its line changed is still drawn: it keeps its
     "Plan changed" mark, but counts here. */
  const ready = pages.filter((page) => page.status === "ready" && page.image_path).length;
  const total = pages.length;
  const allReady = total > 0 && ready === total;

  useEffect(() => {
    if (allReady) onAllReady?.();
  }, [allReady, onAllReady]);

  useEffect(() => {
    onPagesChange?.(pages);
  }, [pages, onPagesChange]);

  function patch(id: string, next: Partial<ColoringPageView>) {
    setPages((prev) => prev.map((page) => (page.id === id ? { ...page, ...next } : page)));
  }

  /* Pages are asked for by id: the plan can move a page while it is drawn. */
  async function drawOne(id: string, redraw = false): Promise<string | null> {
    const page = latest.current.find((item) => item.id === id);
    if (!page || inFlight.current.has(id)) return null;
    inFlight.current.add(id);
    patch(id, { status: "drawing" });
    setErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await fetch(`/api/books/${bookId}/pages/draw`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, position: page.position, redraw }),
      });
      const json = (await res.json().catch(() => null)) as { page?: ColoringPageView; error?: string } | null;
      if (!res.ok || !json?.page) throw new Error(json?.error ?? "page_failed");
      patch(id, json.page);
      return null;
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "already_drawing") {
        /* Another tab, or a request from an earlier visit, is drawing it.
           Shown as drawing, not as a failure: the poll below brings the
           picture in when it lands. */
        inFlight.current.delete(id);
        patch(id, { status: "drawing" });
        return code;
      }
      setErrors((prev) => ({ ...prev, [id]: ERROR_TEXT[code] ?? "Something went wrong. Try again." }));
      patch(id, { status: latest.current.find((item) => item.id === id)?.image_path ? "ready" : "failed" });
      return code;
    } finally {
      inFlight.current.delete(id);
    }
  }

  /* Everything not yet drawn, a couple at a time, until done or stopped.
     Each page is tried once per run: a page the server refuses (redraw cap,
     model failure) used to be picked again at once, in a loop of paid calls.
     Pages whose text changed are only redrawn when the author asks
     (`includeChanged`), never on their own after each edit. */
  async function runQueue(includeChanged = false) {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    stop.current = false;
    /* Resume redraws the pages marked changed when it is clicked, and only
       those, with the text they had then. A line edited during the run is
       still being typed: redrawing it as soon as the plan synced spent one
       of its three redraws on a half-written line, and the page ended up
       "Plan changed" again, out of this run's reach. It waits for the next
       Resume instead. */
    const changed = new Map(
      includeChanged
        ? latest.current
            .filter((page) => page.status === "ready" && page.stale && page.redraws < REDRAW_CAP)
            .map((page) => [page.id, `${page.scene}\n${page.detail}`])
        : [],
    );
    // Draw from the rows the plan settles on, not from the ones it is about to change.
    await beforeStartRef.current?.().catch(() => undefined);
    const tried = new Set<string>();
    const workers = Array.from({ length: CONCURRENCY }, async () => {
      while (!stop.current) {
        const next = latest.current.find(
          (page) =>
            !inFlight.current.has(page.id) &&
            !tried.has(page.id) &&
            (page.status === "pending" ||
              page.status === "failed" ||
              (page.status === "ready" &&
                page.stale &&
                page.redraws < REDRAW_CAP &&
                changed.get(page.id) === `${page.scene}\n${page.detail}`)),
        );
        if (!next) return;
        tried.add(next.id);
        const code = await drawOne(next.id, next.status === "ready" && next.stale);
        if (code && STOP_QUEUE.has(code)) stop.current = true;
      }
    });
    await Promise.all(workers);
    runningRef.current = false;
    setRunning(false);
  }

  /* Start on arrival when there is work; the button restarts after a stop.
     No "already started" guard: in development React mounts, unmounts and
     mounts again, and a guard set on the first pass silenced the second. The
     cleanup cancels the pending start instead. Arrival only: the grid is no
     longer rebuilt after each plan edit (that restarted paid drawing after
     a Stop, and retried every failed page on each save); edits reach it
     through `controlsRef` below.
     The plan may first bring the rows up to date (an edit that reached the
     server after the rows, or not at all). Starting before that drew rows
     with their old line, paid for, then marked "Plan changed" by the sync,
     or drew a page about to be removed. So the start waits for the plan,
     then looks at the rows it settled on, and does not start at all when
     they could not be synced (the plan shows why; Resume is still there). */
  useEffect(() => {
    let cancelled = false;
    const id = window.setTimeout(async () => {
      const inLine = await (beforeStartRef.current?.() ?? Promise.resolve(true)).catch(() => false);
      if (cancelled || !inLine) return;
      if (!latest.current.some((page) => page.status === "pending" || page.status === "failed")) return;
      void runQueue();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  /* The plan's synced rows replace the list (pages added, removed, moved),
     each merged with what this tab holds. A running queue picks up new
     pages on its own; a stopped one stays stopped. */
  useEffect(() => {
    if (!controlsRef) return;
    controlsRef.current = {
      merge(rows) {
        const busy = new Set(inFlight.current);
        const apply = (prev: ColoringPageView[]) => {
          const byId = new Map(prev.map((page) => [page.id, page]));
          const next = rows.map((row) => fromServer(byId.get(row.id), row, busy.has(row.id)));
          return next.length === prev.length && next.every((page, index) => page === prev[index]) ? prev : next;
        };
        /* Also straight into `latest`: a run waiting for the plan to settle
           resumes before React renders, and must pick from these rows, not
           from the ones they replace. The render brings `latest` in line. */
        latest.current = apply(latest.current);
        setPages(apply);
      },
    };
    return () => {
      controlsRef.current = null;
    };
  }, [controlsRef]);

  /* A page can be "drawing" on the server without this tab having asked
     for it: a request from an earlier visit still running. Ask the server
     every few seconds until such pages settle. */
  useEffect(() => {
    const foreignDrawing = pages.some((page) => page.status === "drawing" && !inFlight.current.has(page.id));
    if (!foreignDrawing) return;
    const id = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/books/${bookId}/pages`);
        const json = (await res.json().catch(() => null)) as { pages?: ColoringPageView[] } | null;
        if (!res.ok || !json?.pages) return;
        const byId = new Map(json.pages.map((row) => [row.id, row]));
        const busy = new Set(inFlight.current);
        setPages((prev) => {
          let changed = false;
          const next = prev.map((page) => {
            const row = byId.get(page.id);
            const merged = row && !busy.has(page.id) ? fromServer(page, row, false) : page;
            if (merged !== page) changed = true;
            return merged;
          });
          return changed ? next.sort((a, b) => a.position - b.position) : prev;
        });
      } catch {
        // Next tick will try again.
      }
    }, 8000);
    return () => window.clearInterval(id);
  }, [pages, bookId]);

  const pendingCount = pages.filter(
    (page) =>
      page.status === "pending" ||
      page.status === "failed" ||
      (page.stale && page.redraws < REDRAW_CAP),
  ).length;

  return (
    <div className="rounded-2xl border-2 border-foreground bg-background p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold">Drawing the pages</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Black lines on white, ready to print. Each page can be redrawn up to {REDRAW_CAP} times.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold tabular-nums text-muted-foreground">
            {ready} of {total} drawn
          </span>
          {running ? (
            <button
              type="button"
              onClick={() => {
                stop.current = true;
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold hover:border-destructive/40 hover:text-destructive"
            >
              <Square className="size-3 fill-current" aria-hidden="true" />
              Stop
            </button>
          ) : pendingCount > 0 ? (
            <button
              type="button"
              onClick={() => void runQueue(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 py-1.5 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
            >
              Resume drawing
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-border" aria-hidden="true">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${total > 0 ? Math.round((ready / total) * 100) : 0}%` }}
        />
      </div>

      <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {pages.map((page) => (
          <li key={page.id} className="flex flex-col rounded-xl border border-border bg-surface p-3">
            <div
              className={cn(
                "relative aspect-[8.5/11] overflow-hidden rounded-lg border border-border bg-white",
                page.status === "drawing" && "animate-pulse",
              )}
            >
              {page.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={page.url} alt={`Page ${page.position + 1}: ${page.scene}`} className="h-full w-full object-contain" />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  {page.status === "drawing" ? "Drawing…" : page.status === "failed" ? "Not drawn" : "Waiting"}
                </div>
              )}
              {page.status === "drawing" ? (
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-background/90 py-1.5 text-[11px] font-semibold">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  Drawing
                </span>
              ) : page.stale ? (
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-primary-soft py-1.5 text-[11px] font-semibold text-primary-strong">
                  <TriangleAlert className="size-3.5" aria-hidden="true" />
                  Plan changed
                </span>
              ) : page.status === "ready" ? (
                <span className="absolute right-1.5 top-1.5 rounded-full bg-background p-1">
                  <Check className="size-3 text-emerald-700" aria-hidden="true" />
                </span>
              ) : null}
            </div>
            <div className="mt-2 flex items-start justify-between gap-2">
              <p className="min-w-0 text-xs font-semibold leading-snug">
                <span className="mr-1.5 text-primary-strong">{page.position + 1}</span>
                <span className="line-clamp-2">{page.scene}</span>
              </p>
              <button
                type="button"
                title={page.redraws >= REDRAW_CAP ? "No redraws left for this page" : `Redraw (${REDRAW_CAP - page.redraws} left)`}
                aria-label={`Redraw page ${page.position + 1}`}
                disabled={page.status === "drawing" || page.redraws >= REDRAW_CAP || !page.image_path}
                onClick={() => void drawOne(page.id, true)}
                className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground hover:border-primary hover:text-primary-strong disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            {errors[page.id] ? (
              <p role="alert" className="mt-1 text-[11px] text-destructive">
                {errors[page.id]}
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
