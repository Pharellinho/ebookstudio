"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Sparkles, TriangleAlert } from "lucide-react";
import { COVER_AUTHOR_MAX, COVER_RUN_CAP, COVERS_PER_RUN, coverTitleStale } from "@/lib/cover-rules";
import { cn } from "@/lib/cn";
import { COVER_RUN_CREDITS } from "@/lib/billing/plans";
import { UpgradePanel } from "@/components/app/upgrade-panel";
import { UpgradeTrigger } from "@/components/app/upgrade-dialog";

export type CoverCandidateView = {
  path: string;
  url: string | null;
  variant: string;
  createdAt: string;
  /** The title drawn into the picture, when the cover was made after this was recorded. */
  title?: string;
  /** The free cover drawn while the book was being written. */
  welcome?: boolean;
};

export type CoverState = {
  candidates: CoverCandidateView[];
  /** Path of the chosen cover, or null. */
  chosen: string | null;
  runs: number;
  author: string;
  /** Draws the server is still working on, started before this page was opened.
      Left out, the tab asks the server itself when it opens. */
  drawing?: CoverDrawing;
};

type CoverDrawing = { welcome: boolean; run: boolean };

/** What GET /api/books/[id]/cover answers. */
type CoverReply = { candidates?: CoverCandidateView[]; chosen?: string | null; runs?: number; drawing?: CoverDrawing };

function fetchCovers(bookId: string): Promise<CoverReply | null> {
  return fetch(`/api/books/${bookId}/cover`, { cache: "no-store" })
    .then((res) => (res.ok ? (res.json() as Promise<CoverReply>) : null))
    .catch(() => null);
}

/**
 * The server's covers folded into what the tab shows. Every answer signs
 * each cover again, and a new signature is a new URL: taken every time, it
 * would make the browser download every cover again on each poll, the
 * chosen one at full size. So the covers are only replaced when the set
 * changes (a new cover landed) or one that had no URL now has one.
 */
function mergeReply(prev: CoverState, reply: CoverReply): CoverState {
  const next = reply.candidates;
  const changed =
    next != null &&
    (next.length !== prev.candidates.length ||
      next.some((item, i) => item.path !== prev.candidates[i].path || (item.url != null && prev.candidates[i].url == null)));
  const candidates = changed ? next : prev.candidates;
  const runs = typeof reply.runs === "number" ? reply.runs : prev.runs;
  const chosen = prev.chosen ?? reply.chosen ?? null;
  if (candidates === prev.candidates && runs === prev.runs && chosen === prev.chosen) return prev;
  return { ...prev, candidates, runs, chosen };
}

/* While something is drawing, the tab asks the server for the covers this
   often, and gives up after a while: a draw is cut off well before then. */
const POLL_MS = 5_000;
const POLL_MAX_MS = 6 * 60 * 1000;

function friendlyError(status: number | null, code?: string): string {
  if (status === 429 && code === "cover_cap") return `This book has used all ${COVER_RUN_CAP} cover runs.`;
  if (status === 429) return "Too many cover runs this hour — try again later.";
  if (status === 400 && code === "invalid_author") return "Add the author name first: it is drawn on the cover.";
  if (status === 503 && code === "cover_columns_missing") return "Covers can't be stored yet — the database is missing the cover columns (migration 0011).";
  if (status === 503) return "The image model is unavailable right now.";
  if (status === 402 && code === "upgrade_required") return "New cover runs come with Pro. Your book keeps the cover it already has.";
  if (status === 402 && code === "insufficient_credits") return `A cover run uses ${COVER_RUN_CREDITS} credits, and your balance is too low. Move up a tier or wait for your renewal.`;
  if (status === 502) return "The image model could not draw these. Your credits were given back; the run still counts toward this book's limit.";
  if (status === null) return "Could not reach the server. If the run had started, its covers will appear here on their own.";
  return "Could not generate the covers. Try again in a moment.";
}

const VARIANT_LABEL: Record<string, string> = {
  illustrated: "Illustrated",
  photographic: "Photographic",
  typographic: "Bold & minimal",
};

/** "action/moment" → "Moment"; older ids fall back to the table above. */
function variantLabel(variant: string, welcome = false): string {
  if (welcome) return "Welcome cover";
  if (VARIANT_LABEL[variant]) return VARIANT_LABEL[variant];
  const tail = variant.split("/").pop() ?? variant;
  return tail.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * The Cover tab: one click draws three complete covers — title, subtitle and
 * author name included — and the author picks one. Only the run costs
 * anything; choosing is free. On the free plan there is no run to buy: the
 * covers the book already has can still be chosen, and Pro is offered instead.
 */
export function CoverStudio({
  bookId,
  title,
  initial,
  pro,
  onChosenUrl,
}: {
  bookId: string;
  /** The book's current title, to spot covers drawn under an older one. */
  title: string;
  initial: CoverState;
  /** The account is on Pro: cover runs are paid in credits. False on free. */
  pro: boolean;
  /** Told the chosen cover's URL whenever it changes (another pick, a new run). */
  onChosenUrl?: (url: string) => void;
}) {
  const [state, setState] = useState<CoverState>(initial);
  const [generating, setGenerating] = useState(false);
  const [drawing, setDrawing] = useState<CoverDrawing>(initial.drawing ?? { welcome: false, run: false });
  /* False until the tab knows whether something is drawing: a page that
     did not say (the coloring book's) is asked about once, on opening. */
  const [checked, setChecked] = useState(initial.drawing !== undefined);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /* A run started before this page was opened (a reload, a trip to the
     preview) is still drawing: its covers are coming, and a second paid run
     now would only be a mistake. */
  const busy = generating || drawing.run;
  const waiting = drawing.welcome || drawing.run;
  const canGenerate = !busy && checked;

  useEffect(() => {
    if (checked) return;
    let stopped = false;
    void fetchCovers(bookId).then((json) => {
      if (stopped) return;
      if (json) setState((prev) => mergeReply(prev, json));
      if (json?.drawing) setDrawing(json.drawing);
      // No answer: carry on as before; the server still refuses a second run.
      setChecked(true);
    });
    return () => {
      stopped = true;
    };
  }, [bookId, checked]);

  /* The server keeps drawing after the page that asked has gone, and never
     calls back: ask it for the covers until the draw is done. */
  useEffect(() => {
    if (generating || !waiting) return;
    let stopped = false;
    let timer: number | undefined;
    const started = Date.now();
    const tick = async () => {
      const json = await fetchCovers(bookId);
      if (stopped) return;
      if (json) setState((prev) => mergeReply(prev, json));
      if (json?.drawing) setDrawing(json.drawing);
      // No answer: keep asking. An answer saying nothing is drawing: done.
      if (json?.drawing && !json.drawing.welcome && !json.drawing.run) return;
      if (Date.now() - started > POLL_MAX_MS) {
        setDrawing({ welcome: false, run: false });
        return;
      }
      timer = window.setTimeout(() => void tick(), POLL_MS);
    };
    timer = window.setTimeout(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [bookId, generating, waiting]);

  const remaining = Math.max(0, COVER_RUN_CAP - state.runs);
  const chosen = state.candidates.find((c) => c.path === state.chosen) ?? null;
  /* The coloring book's reader shows the chosen cover: it follows a new pick
     here. Never told "none": the reader may hold a cover this tab has not
     heard of yet (the welcome cover, drawn while the pages were). */
  const chosenUrl = chosen?.url ?? null;
  useEffect(() => {
    if (chosenUrl) onChosenUrl?.(chosenUrl);
  }, [chosenUrl, onChosenUrl]);
  /* Runs come in threes; the welcome cover stands apart and never counts as one. */
  const fromRuns = state.candidates.filter((c) => !c.welcome);
  const welcome = state.candidates.find((c) => c.welcome) ?? null;
  const latest = fromRuns.slice(-COVERS_PER_RUN);
  const others = [...(welcome ? [welcome] : []), ...fromRuns.slice(0, -COVERS_PER_RUN)];
  /* The model draws the title into the picture, so a renamed book makes
     the chosen cover say something else. */
  const stale = chosen ? coverTitleStale(chosen, title) : false;

  async function generate() {
    if (!pro || !canGenerate || remaining === 0) return;
    if (!state.author.trim()) {
      setError("Add the author name first: it is drawn on the cover.");
      return;
    }
    setGenerating(true);
    setError(null);
    type Reply = { candidates?: CoverCandidateView[]; chosen?: string | null; runs?: number; error?: string; partial?: boolean };
    let status: number | null = null;
    let json: Reply | null = null;
    try {
      const res = await fetch(`/api/books/${bookId}/cover/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          author: state.author.trim().slice(0, COVER_AUTHOR_MAX),
        }),
      });
      status = res.status;
      json = (await res.json().catch(() => null)) as Reply | null;
    } catch {
      status = null;
    }
    setGenerating(false);
    if (typeof json?.runs === "number") {
      const runs = json.runs;
      setState((prev) => ({ ...prev, runs }));
    }
    if (status === 409 && json?.error === "cover_drawing") {
      // Another run of this book is drawing: wait for its covers instead.
      setDrawing((prev) => ({ ...prev, run: true }));
      return;
    }
    if (status !== 200 || !json?.candidates) {
      setError(friendlyError(status, json?.error));
      /* No real answer (the connection dropped, or the platform answered for
         a server that did not): the run may well be drawing or done. Ask
         the server instead of guessing; it says when nothing is drawing. */
      if (status === null || (status >= 500 && !json?.error)) {
        setDrawing((prev) => ({ ...prev, run: true }));
      }
      return;
    }
    setDrawing((prev) => ({ ...prev, run: false }));
    const candidates = json.candidates;
    // The server picks the first new cover when the book had none: follow it.
    const chosen = json.chosen ?? null;
    setState((prev) => ({ ...prev, candidates, chosen: prev.chosen ?? chosen }));
    if (json.partial) setError("Not every cover in this run could be drawn; here are the others.");
  }

  async function choose(path: string) {
    if (choosing || path === state.chosen) return;
    setChoosing(path);
    setError(null);
    let ok = false;
    try {
      const res = await fetch(`/api/books/${bookId}/cover/choose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      ok = res.ok;
    } catch {
      ok = false;
    }
    setChoosing(null);
    if (!ok) {
      setError("Could not save your choice. Try again in a moment.");
      return;
    }
    setState((prev) => ({ ...prev, chosen: path }));
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div>
        {chosen?.url ? (
          <figure className="mx-auto max-w-[24rem]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={chosen.url}
              alt="Chosen cover"
              className="w-full rounded-lg shadow-[0_1px_2px_rgba(0,0,0,0.06),0_24px_48px_-20px_rgba(0,0,0,0.35)]"
            />
            <figcaption className="mt-2 text-center text-xs text-muted-foreground">
              Your cover · {variantLabel(chosen.variant, chosen.welcome)}
            </figcaption>
            {stale ? (
              <div
                role="alert"
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary-soft px-4 py-3 text-sm"
              >
                <span className="inline-flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-primary-strong" aria-hidden="true" />
                  <span>
                    <span className="font-semibold">The title has changed.</span>{" "}
                    This cover shows the old one: “{chosen.title}”.
                  </span>
                </span>
                {pro ? (
                  <button
                    type="button"
                    onClick={() => void generate()}
                    disabled={!canGenerate || remaining === 0}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-extrabold text-on-primary hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Regenerate
                  </button>
                ) : (
                  <UpgradeTrigger
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    Redraw with Pro
                  </UpgradeTrigger>
                )}
              </div>
            ) : null}
          </figure>
        ) : drawing.welcome ? (
          <div
            role="status"
            className="mx-auto flex aspect-[2/3] max-w-[24rem] flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-surface p-6 text-center"
          >
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 font-display text-base font-semibold">Your free cover is on its way</p>
            <p className="mt-2 text-sm text-muted-foreground">
              It is still being drawn and appears here on its own, usually within a minute or two.
            </p>
          </div>
        ) : (
          <div className="mx-auto flex aspect-[2/3] max-w-[24rem] flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-surface p-6 text-center">
            <p className="font-display text-base font-semibold">No cover yet</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {pro
                ? "Add the author name, then generate three covers and pick one."
                : "New covers come with Pro."}
            </p>
          </div>
        )}

        {busy ? (
          <div role="status" className="mt-8">
            <p className="text-center text-xs text-muted-foreground">
              {generating
                ? "Drawing three covers…"
                : "A run you started earlier is still drawing. Its covers appear here on their own."}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-3">
              {Array.from({ length: COVERS_PER_RUN }).map((_, i) => (
                <div key={i} className="aspect-[2/3] animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          </div>
        ) : null}

        {!busy && latest.length > 0 ? (
          <CandidateGrid
            title="Latest run — pick one"
            items={latest}
            chosen={state.chosen}
            choosing={choosing}
            onChoose={choose}
          />
        ) : null}
        {!busy && others.length > 0 ? (
          <CandidateGrid
            title="Other covers"
            items={others}
            chosen={state.chosen}
            choosing={choosing}
            onChoose={choose}
            compact
          />
        ) : null}
      </div>

      <div className="space-y-5">
        <div>
          <label htmlFor="cover-author" className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Author name on the cover
          </label>
          <input
            id="cover-author"
            value={state.author}
            maxLength={COVER_AUTHOR_MAX}
            onChange={(event) => setState((prev) => ({ ...prev, author: event.target.value }))}
            placeholder="Exactly as it should appear"
            className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          />
        </div>
        {pro ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void generate()}
                disabled={!canGenerate || remaining === 0}
                className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="size-3.5" aria-hidden="true" />
                )}
                Generate {COVERS_PER_RUN} covers · {COVER_RUN_CREDITS} credits
              </button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {remaining} of {COVER_RUN_CAP} runs left · Pro
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {welcome
                ? "Your first cover was drawn for free while Scribe wrote the book. "
                : ""}
              Each run draws {COVERS_PER_RUN} complete covers in three directions suited to
              your subject, with the title, subtitle and author name in the picture. Check the
              spelling before you choose: what you see is the final file.
            </p>
          </>
        ) : (
          /* Free plan: no run to buy, so no price and no counter, only what
             Pro adds. The covers already here stay free to choose. */
          <UpgradePanel
            title="New covers"
            body={`${
              welcome ? "Your first cover was drawn for free with the book, and it stays yours. " : ""
            }With Pro, each run draws ${COVERS_PER_RUN} complete covers suited to your subject, with the title, subtitle and author name in the picture.`}
          />
        )}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function CandidateGrid({
  title,
  items,
  chosen,
  choosing,
  onChoose,
  compact = false,
}: {
  title: string;
  items: CoverCandidateView[];
  chosen: string | null;
  choosing: string | null;
  onChoose: (path: string) => void;
  compact?: boolean;
}) {
  return (
    <section className="mt-8">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <div role="radiogroup" aria-label={title} className={cn("mt-3 grid gap-3", compact ? "grid-cols-4 sm:grid-cols-6" : "grid-cols-3")}>
        {items.map((item) => {
          const active = item.path === chosen;
          return (
            <button
              key={item.path}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={choosing != null}
              onClick={() => onChoose(item.path)}
              className={cn(
                "group relative cursor-pointer overflow-hidden rounded-lg border-2 bg-muted text-left transition-colors disabled:cursor-wait",
                active ? "border-foreground" : "border-transparent hover:border-primary/60",
              )}
            >
              {item.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.url} alt={`Cover option, ${variantLabel(item.variant, item.welcome)}`} className="aspect-[2/3] w-full object-cover" />
              ) : (
                <div className="aspect-[2/3] w-full" />
              )}
              {!compact ? (
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-background/90 px-2 py-1.5 text-[11px] font-semibold">
                  {variantLabel(item.variant, item.welcome)}
                  {choosing === item.path ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : active ? (
                    <Check className="size-3.5 text-primary-strong" aria-hidden="true" />
                  ) : (
                    <span className="text-muted-foreground">Use this</span>
                  )}
                </span>
              ) : active ? (
                <span className="absolute right-1 top-1 rounded-full bg-background p-0.5">
                  <Check className="size-3 text-primary-strong" aria-hidden="true" />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </section>
  );
}
