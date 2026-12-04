"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookImage,
  Check,
  Loader2,
  Pencil,
  Sparkles,
  Square,
} from "lucide-react";
import { formats } from "@/lib/content";
import { COVER_AUTHOR_MAX } from "@/lib/cover-rules";
import { takeHandoffIdea } from "@/lib/idea-handoff";
import { FormatCard } from "@/components/app/format-card";
import { MarkdownBody } from "@/components/app/markdown-body";

type Step = "idea" | "format" | "titles" | "outline" | "writing" | "done";

/* An unfinished book loaded from the database (see /create?resume=…). The
   flow opens on the writing screen, stopped, with the finished chapters in
   place; "Resume writing" continues the same book on the server. */
export type ResumeBook = {
  id: string;
  status: string;
  /** Still being written right now: in another tab, or by the server on its
   *  own after the page that started it was left. Not "paused". */
  running: boolean;
  /** Nobody is writing it, but it should go on by itself: a slice ended and
   *  its hand-over was not picked up, a run the platform cut off, or a paid
   *  book whose tab closed before the first chapter. The page picks it up
   *  as soon as it opens. */
  continuing?: boolean;
  /** Why the last run failed (a server code), when the book is "failed". */
  failure?: string | null;
  /** The book already has a cover: it is shown, and no welcome cover is asked for. */
  hasCover: boolean;
  coverUrl: string | null;
  idea: string;
  formatSlug: string;
  formatName: string;
  title: string;
  subtitle: string;
  outline: { title: string; summary: string }[];
  chapters: { position: number; title: string; body: string; done: boolean }[];
  /** A paid whole-book regeneration in progress: same outline, every chapter written again. */
  regenerating?: boolean;
  /** Start writing as soon as the page opens (the studio has just armed a regeneration). */
  autoStart?: boolean;
};

/* The line under each suggested title is its subtitle: the book keeps it,
   on the cover, the title page and in the studio. */
type TitleOption = { title: string; subtitle: string };
type OutlineChapter = { title: string; summary: string };

type LiveChapter = {
  position: number;
  title: string;
  body: string;
  status: "pending" | "writing" | "ready";
};

/* The welcome cover has its own little life, separate from the chapters:
   it starts with them, and whether it arrives or fails changes nothing
   about the writing. "elsewhere": an earlier visit's request is still
   drawing it, so this page does not draw a second one. */
type CoverStatus = "idle" | "drawing" | "ready" | "failed" | "elsewhere";

/* Once the last chapter is in, wait this long at most for a cover still
   being drawn before opening the studio anyway. */
const COVER_GRACE_MS = 90_000;

/* A run that was just stopped lets go of its chapter within one server
   heartbeat, and a run the platform cut off frees the book within a minute.
   Resuming in that window is answered "still being written": the page asks
   again every few seconds for this long instead of sending the reader away. */
const RESTART_WAIT_MS = 80_000;
const RESTART_POLL_MS = 4_000;

/* While a run this page is not reading is going on (another tab, the server
   writing on its own after the page was left, or this page's own run after
   its connection dropped), the book is looked at this often: its saved
   chapters show up here, and the page knows when the run has let go of it. */
const WATCH_POLL_MS = 5_000;
/* The server sends a "ping" every 10 s while it writes. A stream silent for
   this long is a dead connection (a locked phone leaves the read hanging
   for good): the page stops reading it and watches the book instead. The
   writing itself goes on on the server. */
const STREAM_SILENCE_MS = 45_000;
/* Back on the page after this long without a byte (the phone was locked,
   the tab frozen): the open stream is presumed dead and the page watches
   the book instead of waiting on it. */
const RETURN_STALE_MS = 20_000;
/* How many times one visit picks the book up on its own (a hand-over nobody
   claimed, a run the platform cut off). Each one is a slice the server
   would write anyway; the ceiling only stops a loop that never progresses. */
const AUTO_CLAIMS_MAX = 20;

/* Where a book the reader is not writing here went: still being written
   somewhere else, or stopped from somewhere else. */
type Elsewhere = "running" | "stopped";

/* A writing request this page sent: the book, and the page's own id for
   the request, which is how the server knows which run Stop is about. */
type LiveRun = { id: string; attempt: string };

/* What the server has saved of a book, read while another run writes it.
   A ready chapter's body is left out when the page already shows it ready. */
type SavedBook = {
  status: string;
  running: boolean;
  /** Nobody writes it, but it should go on: this page picks it up. */
  continuing: boolean;
  /** Why the last run failed, when the book is "failed". */
  error: string | null;
  chapters: { position: number; title: string; body?: string; status: string }[];
};

const EXAMPLES = [
  "A step-by-step guide to growing your first vegetable garden",
  "10 ways to grow Instagram followers organically without paid ads",
  "A calm evening routine for exhausted parents",
];

/* Server routes answer with short codes. Readers get sentences instead. */
const ERROR_TEXT: Record<string, string> = {
  openai_not_configured:
    "Scribe's writing model isn't connected on this server yet. This is a setup issue on our side, not something you did.",
  rate_limited: "You've hit the hourly limit. Give it an hour and try again.",
  already_generating:
    "Scribe is already writing this book. Its chapters show up here as they are saved.",
  call_too_short:
    "Scribe's server isn't giving a chapter enough time to be written. This is a setup issue on our side, not something you did.",
  already_written: "This book is already finished. Opening the studio…",
  not_an_ebook: "Coloring books are made in the coloring studio, not here.",
  not_found: "This book could not be found. It may have been deleted.",
  unauthorized: "Your session has expired. Sign in again to continue.",
  forbidden: "This request was blocked. Reload the page and try again.",
  invalid_json: "Something went wrong sending your idea. Try again.",
  invalid_idea: "Tell Scribe a bit more — at least a sentence, and no more than 1200 characters.",
  invalid_format: "That format is not available. Pick another one.",
  invalid_outline: "The outline could not be read. Go back a step and try again.",
  invalid_title: "That title can't be used. Pick another one, or shorten it.",
  invalid_author: "The author name is too long. Shorten it and try again.",
  email_required: "Your account needs an email address before Scribe can write a book.",
  profile_unavailable: "Your account isn't fully set up yet. Reload the page and try again.",
  create_failed: "Your book couldn't be created, and nothing was charged. Try again in a moment.",
  creating: "Your book is still being set up. Wait a few seconds and press the button again.",
  retry_same: "Something went wrong on our side. Press the button again: you will not be charged twice.",
  suggest_failed: "Scribe couldn't come up with that just now. Try again in a moment.",
  upgrade_required: "Your free book has been used. Pro opens the next ones.",
  insufficient_credits: "You don't have enough credits for this book. Move up a tier, or wait for your renewal.",
  ai_unavailable:
    "Scribe's writing model is busy or out of reach right now. Every finished chapter is saved: try again in a few minutes.",
  ai_slow:
    "Scribe's writing model is very slow right now, so the next chapter could not be finished. Every finished chapter is saved: try again in a few minutes.",
  generation_failed:
    "Scribe couldn't finish this book. Every finished chapter is saved: press the button below to try again.",
  server_unavailable: "Scribe couldn't be reached just now. Try again in a moment.",
  network: "Your connection seems to be down. Check it, then try again.",
  connection_lost:
    "The connection to Scribe dropped, but Scribe keeps writing. Reopen the book from your dashboard to follow it.",
  generating: "Scribe is busy with this book right now. Try again when it's done.",
  regenerating: "Scribe is busy with this book right now. Try again when it's done.",
  outline_mismatch:
    "This book's chapters no longer match its plan, so it can't be regenerated as a whole. Regenerate chapters one by one instead.",
  regen_unavailable: "Regenerating is unavailable right now. Nothing was charged.",
  not_regenerating: "This book isn't being regenerated any more. Opening the studio…",
};

/* An "error" event from the writing stream, with what the server said
   about it (a regeneration says whether the book was put back and refunded). */
class StreamError extends Error {
  constructor(
    code: string,
    readonly detail: Record<string, unknown>,
  ) {
    super(code);
    this.name = "StreamError";
  }
}

/* How a regeneration ended on this page, when it did not simply finish. */
type RegenEnd =
  | { kind: "restored"; refunded: number }
  | { kind: "failed" }
  | { kind: "cancelled"; kept: number; refunded: number }
  /* The book was seen ready again without this page's stream saying how the
     regeneration ended (finished, rolled back or cancelled elsewhere). */
  | { kind: "ended" };

function friendlyError(raw: unknown): string {
  // fetch() itself failed: offline, or the connection was reset.
  if (raw instanceof TypeError) return ERROR_TEXT.network;
  const code = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  if (ERROR_TEXT[code]) return ERROR_TEXT[code];
  /* Anything else is not a sentence written for readers: an unknown code, a
     provider's message, or a parser's ("Unexpected token '<'"). It never
     reaches the screen. */
  return "Something went wrong on our side. Try again in a moment.";
}

/* The body of a reply, or {} when it is not our JSON: a platform error page
   or a timeout must not surface as a parse error. */
async function readReply<T extends object>(res: Response): Promise<Partial<T> & { error?: unknown }> {
  const json = (await res.json().catch(() => null)) as (Partial<T> & { error?: unknown }) | null;
  return json && typeof json === "object" ? json : {};
}

/* The code a failed reply stands for: the route's own, or one read from the
   status when the reply was not ours (an expired session, a platform page). */
function failureCode(res: Response, json: { error?: unknown }): string {
  if (typeof json.error === "string" && json.error) return json.error;
  if (res.status === 401) return "unauthorized";
  if (res.status === 404) return "not_found";
  if (res.status === 429) return "rate_limited";
  return "server_unavailable";
}

/* A fresh id: one per book creation, and one per writing request. */
function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/* Tells the server to stop writing a book: Stop. Always the whole book,
   whoever writes it (this page, another tab, or the server going on by
   itself), and it leaves a mark that keeps the book from going on by
   itself later. Closing the page never calls this: the writing goes on.
   `attempt` only adds one thing: this page's own request, if it is still
   on its way, never starts. keepalive lets the request leave even while
   the page is going away. True when the server heard it: closing the page
   no longer stops anything, so a Stop that was refused (an expired
   session, no network yet after unlocking a phone) must never be shown as
   done. 404: the book is gone, there is nothing left to stop. Each try is
   bounded: a request left hanging (a half-open connection, a captive
   network right after unlocking a phone) would otherwise hold "Stopping…"
   for as long as the browser cares to wait, often a minute or more. */
const STOP_REQUEST_TIMEOUT_MS = 8_000;

async function requestServerStop(id: string, attempt?: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/books/${id}/generate`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(attempt ? { attempt } : {}),
      keepalive: true,
      signal: AbortSignal.timeout(STOP_REQUEST_TIMEOUT_MS),
    });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/* Stop, asked again a couple of times before giving up: an expired
   session is refreshed within seconds, and a phone's network comes back.
   Bounded, so the author hears within a few seconds that it did not work.
   `stillWanted` is asked before every retry: once the page has moved on (a
   Resume, a newer Stop), a late retry would stop the run the author has
   just resumed, so it is never sent. */
const STOP_RETRY_DELAYS_MS = [0, 1_500, 4_000];

async function stopOnServer(id: string, attempt?: string, stillWanted?: () => boolean): Promise<boolean> {
  for (const wait of STOP_RETRY_DELAYS_MS) {
    if (wait) {
      await new Promise((resolve) => window.setTimeout(resolve, wait));
      if (stillWanted && !stillWanted()) return false;
    }
    if (await requestServerStop(id, attempt)) return true;
  }
  return false;
}

const STOP_FAILED = "Scribe couldn't be stopped. Check your connection, then press Stop again.";
/* How long an unheard Stop is sent again on its own (see the watch). */
const STOP_RESEND_WINDOW_MS = 2 * 60_000;

/* Refusals of a writing request that say "not now" rather than "no": the
   server failed before it could answer properly, or the session cookie
   expired. Neither says anything about whether the book should go on. */
const TRANSIENT_REFUSALS = new Set(["server_unavailable", "unauthorized"]);

/* What the server has saved of the book, or null when it could not be read
   (offline, signed out): the caller simply looks again later. The slim
   "watch" reply: `have` lists the chapters already ready on screen, whose
   text is not sent again (a novel's chapters every 5 s add up). */
async function readSavedBook(id: string, signal: AbortSignal, have: number[]): Promise<SavedBook | null> {
  try {
    const res = await fetch(`/api/books/${id}?watch=1&have=${have.join(",")}`, { signal, cache: "no-store" });
    if (!res.ok) return null;
    const json = await readReply<{
      book: { status?: unknown; running?: unknown; continuing?: unknown; error?: unknown };
      chapters: SavedBook["chapters"];
    }>(res);
    if (!json.book) return null;
    return {
      status: String(json.book.status ?? ""),
      running: json.book.running === true,
      continuing: json.book.continuing === true,
      error: typeof json.book.error === "string" && json.book.error ? json.book.error : null,
      chapters: Array.isArray(json.chapters) ? json.chapters : [],
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return null;
  }
}

/* The chapters on screen, brought up to what the server has saved. A
   chapter streamed here keeps its text until the saved one replaces it.
   The server leaves out only the text of chapters already ready here, and
   those return early, so a ready row carries its text. */
function withSaved(prev: LiveChapter[], saved: SavedBook): LiveChapter[] {
  return prev.map((chapter): LiveChapter => {
    const row = saved.chapters.find((item) => item.position === chapter.position);
    if (!row || chapter.status === "ready") return chapter;
    if (row.status === "ready") {
      return { ...chapter, title: row.title || chapter.title, body: row.body ?? chapter.body, status: "ready" };
    }
    if (row.status === "writing") {
      return chapter.status === "writing" ? chapter : { ...chapter, body: "", status: "writing" };
    }
    return { ...chapter, body: "", status: "pending" };
  });
}

/* A wait that the Stop button (or leaving the page) cuts short. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

/* The chapters a resumed book opens with. Chapter rows only exist once a
   first writing call has run, so a book refused or stopped before that has
   an outline and no rows: its chapters come from the outline, or the screen
   would stay empty for the whole run. */
function resumeChapters(resume?: ResumeBook): LiveChapter[] {
  if (!resume) return [];
  if (resume.outline.length > 0) {
    const saved = new Map(resume.chapters.map((chapter) => [chapter.position, chapter]));
    return resume.outline.map((planned, position): LiveChapter => {
      const row = saved.get(position);
      return row?.done
        ? { position, title: row.title || planned.title, body: row.body, status: "ready" }
        : { position, title: planned.title, body: "", status: "pending" };
    });
  }
  return resume.chapters.map(
    (chapter): LiveChapter => ({
      position: chapter.position,
      title: chapter.title,
      body: chapter.done ? chapter.body : "",
      status: chapter.done ? "ready" : "pending",
    }),
  );
}

export function ScribeFlow({
  defaultAuthor = "",
  resume,
  wallet = { plan: "free", balance: 0 },
}: {
  defaultAuthor?: string;
  resume?: ResumeBook;
  /** What the account can spend: the free book, or Pro credits. */
  wallet?: { plan: "free" | "pro"; balance: number };
}) {
  const router = useRouter();
  /* One id for this book's creation, sent with the request: a double click
     or a retry after a network cut is recognised by the server as the same
     book, created and paid for once. */
  const creationId = useRef<string>(newRequestId());
  const building = useRef(false);
  /* The book a creation id was minted for. A retry of the same book keeps
     its id (so it is never made or paid twice); a different book (idea,
     format, title or outline changed) gets a new one, rather than quietly
     reopening the earlier book. */
  const creationFor = useRef<string | null>(null);
  function requestIdFor(book: unknown): string {
    const key = JSON.stringify(book);
    if (creationFor.current !== null && creationFor.current !== key) creationId.current = newRequestId();
    creationFor.current = key;
    return creationId.current;
  }
  const [balance, setBalance] = useState(wallet.balance);
  const [step, setStep] = useState<Step>(resume ? "writing" : "idea");
  const [idea, setIdea] = useState(resume?.idea ?? "");
  const [statusLine, setStatusLine] = useState(
    resume
      ? resume.running || resume.continuing
        ? "Scribe is still writing."
        : resume.regenerating
          ? resume.status === "failed"
            ? "The regeneration couldn't finish."
            : "Regeneration paused."
          : "Generation stopped."
      : "Scribe is listening.",
  );
  /* A paid regeneration of a finished book: same writing screen, but it
     never goes back to the outline, and it ends in the studio. */
  const regenerating = Boolean(resume?.regenerating);
  const [regenEnd, setRegenEnd] = useState<RegenEnd | null>(
    resume?.regenerating && resume.status === "failed" ? { kind: "failed" } : null,
  );
  const [cancelling, setCancelling] = useState(false);
  const autoStarted = useRef(false);
  const writingLine = regenerating ? "Scribe is rewriting your book…" : "Scribe is writing your book…";
  const [busy, setBusy] = useState(false);
  /* A book that failed while nobody was watching (the server writing on
     its own) says why when it is opened. A regeneration has its own panel. */
  const [error, setError] = useState<string | null>(
    resume?.failure && !resume.regenerating ? friendlyError(resume.failure) : null,
  );

  const [formatSlug, setFormatSlug] = useState(resume?.formatSlug ?? "lead-magnet");
  const [formatName, setFormatName] = useState(resume?.formatName ?? "Lead Magnet");
  const [formatReason, setFormatReason] = useState("");
  /* What the chosen format costs on Pro, shown before anything is written. */
  const [credits, setCredits] = useState(25);
  const [showFormatPicker, setShowFormatPicker] = useState(false);
  const [chapterRange, setChapterRange] = useState("5–7");

  const [titles, setTitles] = useState<TitleOption[]>([]);
  const [selectedTitle, setSelectedTitle] = useState(resume?.title ?? "");
  const [customTitle, setCustomTitle] = useState("");
  const [customSubtitle, setCustomSubtitle] = useState("");
  const [showCustomTitle, setShowCustomTitle] = useState(false);

  const [outlineChapters, setOutlineChapters] = useState<OutlineChapter[]>(
    resume?.outline.length
      ? resume.outline
      : (resume?.chapters ?? []).map((chapter) => ({ title: chapter.title, summary: "" })),
  );
  const [subtitle, setSubtitle] = useState(resume?.subtitle ?? "");
  /* Drawn on the cover and printed on the title page. Starts as the account
     name; a pen name goes here, before anything is drawn. */
  const [author, setAuthor] = useState(defaultAuthor.slice(0, COVER_AUTHOR_MAX));

  const [bookId, setBookId] = useState<string | null>(resume?.id ?? null);
  const generation = useRef<AbortController | null>(null);
  /* Set by the Stop button before aborting, so the abort is reported as a
     stop the user asked for rather than swallowed as an unmount. */
  const stopRequested = useRef(false);
  const [stopped, setStopped] = useState(Boolean(resume));
  /* Set when the book is not paused but being written (or was stopped)
     somewhere else: the banner says so, and offers Stop while it runs. */
  const [elsewhere, setElsewhere] = useState<Elsewhere | null>(
    resume?.running || resume?.continuing ? "running" : null,
  );
  /* The writing request this page has going, from the moment it is sent
     (the server may take a second to start it). Stop names it, so a request
     still on its way never starts. Leaving the page does not stop it: the
     server writes on, and the book waits on the dashboard. */
  const liveRun = useRef<LiveRun | null>(null);
  /* Set when the page stops reading its own stream on purpose (back from
     the page cache, a phone unlocked, a silent stream): the abort that
     follows means "watch the book now", not "stopped". */
  const reattach = useRef(false);
  /* When this page last received anything from the writing stream. */
  const lastByteAt = useRef(0);
  /* How many times this visit picked the book up on its own. */
  const autoClaims = useRef(0);
  /* The author pressed Stop and the server never heard it. The page goes
     back to watching, but it must not pick the book up on its own: only a
     new click (Stop again, Resume) moves it on. */
  const stopUnconfirmed = useRef(false);
  /* When that Stop last failed: it is sent again automatically only for a
     short while (a session refreshed, a network back), never hours later,
     when the author may have resumed the book somewhere else. */
  const stopFailedAt = useRef(0);
  /* The same, for the banner: the last look found nobody writing the book
     (it waits for someone to take it) while the Stop is still unheard.
     "Scribe is writing in the background" would be false then. */
  const [stopPending, setStopPending] = useState(false);
  /* A Stop on its way to the server: the page says "Stopping…", with no
     Resume, until it is heard. Closing the page no longer stops anything,
     so "Writing stopped" before the server has heard it could send the
     author away from a book that is still being written. The ref is for
     code that runs before the next render; the state is for the banner.
     Numbered, so only the latest press reports back. */
  const stopInFlight = useRef(false);
  const [stopping, setStopping] = useState(false);
  const stopSeq = useRef(0);
  function setStopInFlight(on: boolean) {
    stopInFlight.current = on;
    setStopping(on);
  }
  const [liveChapters, setLiveChapters] = useState<LiveChapter[]>(() => resumeChapters(resume));
  /* The chapters on screen, for the watch loop, which outlives renders. */
  const liveRef = useRef(liveChapters);
  useEffect(() => {
    liveRef.current = liveChapters;
  }, [liveChapters]);
  const [activePosition, setActivePosition] = useState(
    () => resumeChapters(resume).find((chapter) => chapter.status !== "ready")?.position ?? 0,
  );
  const [writingLabel, setWritingLabel] = useState("");

  const coverRequest = useRef<AbortController | null>(null);
  const [coverStatus, setCoverStatus] = useState<CoverStatus>(
    resume?.coverUrl ? "ready" : "idle",
  );
  const [coverUrl, setCoverUrl] = useState<string | null>(resume?.coverUrl ?? null);

  const ebookFormats = useMemo(
    () => formats.filter((f) => f.slug !== "coloring-book"),
    [],
  );

  /* Leaving the page (closing the tab, navigating away, locking the phone)
     never stops the writing: the server writes on by itself and the book
     waits on the dashboard. This page only lets go of its own requests.
     What it must notice is coming back to a stream that died meanwhile: a
     page restored from the browser's cache, or a phone unlocked after the
     read was left hanging. It then stops waiting on that stream and
     watches the book, whose saved chapters show up as they come. */
  useEffect(() => {
    const watchInstead = () => {
      reattach.current = true;
      liveRun.current = null;
      generation.current?.abort();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && liveRun.current) watchInstead();
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (liveRun.current && Date.now() - lastByteAt.current > RETURN_STALE_MS) watchInstead();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
      // Only this page's own fetches: the run on the server goes on.
      liveRun.current = null;
      generation.current?.abort();
      coverRequest.current?.abort();
    };
  }, []);

  /* The book is being written by a run this page does not read: another
     tab, or the server going on by itself after the page that started it
     was left. Its saved chapters show up here. When the book should go on
     but nobody holds it (a hand-over nobody picked up, a run the platform
     cut off), this page picks it up, live, once it is sure nobody else
     will; a refusal (someone else was quicker, or the author stopped it)
     just comes back here or stops. Not running twice in a row, so the
     blink between two slices is not taken for an ending, ends the watch. */
  useEffect(() => {
    if (elsewhere !== "running" || !bookId || busy) return;
    const watch = new AbortController();
    void (async () => {
      let idle = 0;
      /* Polls in a row that found the book waiting for someone to take it. */
      let wanted = 0;
      /* Polls in a row that could not read the book (offline, signed out). */
      let unread = 0;
      /* A Stop sent again from here is on its way: one at a time. */
      let resending = false;
      try {
        while (true) {
          await pause(WATCH_POLL_MS, watch.signal);
          const have = liveRef.current
            .filter((chapter) => chapter.status === "ready")
            .map((chapter) => chapter.position);
          const saved = await readSavedBook(bookId, watch.signal, have);
          /* The banner says the writing goes on in the background, which
             this page cannot see while it reads nothing: the status line
             says so rather than stay silent for as long as the phone is
             offline. */
          if (!saved) {
            unread++;
            if (unread === 3) setStatusLine("Scribe can't be reached right now. Check your connection.");
            continue;
          }
          if (unread >= 3) setStatusLine("Scribe is still writing.");
          unread = 0;
          /* Ready again during a regeneration may mean finished, rolled back
             or cancelled: never claim the new version is done. */
          if (saved.status === "ready" && stopUnconfirmed.current) {
            /* Finished (or rolled back) anyway: there is nothing left to
               stop, and no Stop button to press again. */
            stopUnconfirmed.current = false;
            setStopPending(false);
            setError((shown) => (shown === STOP_FAILED ? null : shown));
          }
          if (regenerating && saved.status === "ready") {
            setStopped(true);
            setElsewhere(null);
            setRegenEnd({ kind: "ended" });
            setStatusLine("Scribe has stopped working on this book.");
            return;
          }
          setLiveChapters((prev) => withSaved(prev, saved));
          if (saved.status === "ready") {
            setStopped(false);
            setElsewhere(null);
            setStatusLine("Scribe finished your book.");
            setStep("done");
            return;
          }
          /* The author's Stop never reached the server, and the book could
             just be read: the network and the session work again, so the
             Stop is sent again, without waiting for a new press. Left
             unsent, a book nobody holds would be taken again by the
             server's continuation, or start by itself the next time it is
             opened, which is the reverse of what the author asked. Once it
             is heard, the book is shown stopped, as after any Stop. */
          if (
            stopUnconfirmed.current &&
            !resending &&
            Date.now() - stopFailedAt.current < STOP_RESEND_WINDOW_MS
          ) {
            resending = true;
            const seq = stopSeq.current;
            const current = () => !watch.signal.aborted && seq === stopSeq.current && stopUnconfirmed.current;
            void stopOnServer(bookId, undefined, current).then((heard) => {
              resending = false;
              if (!heard || !current()) return;
              // Before anything else: a look already on its way must not take the book.
              watch.abort();
              stopUnconfirmed.current = false;
              setError((shown) => (shown === STOP_FAILED ? null : shown));
              showStopped(null);
            });
          }
          if (saved.running) {
            idle = 0;
            wanted = 0;
            setStopPending(false);
            /* A refusal that only meant "not now" (see streamGeneration) no
               longer applies: the book is moving. An unheard Stop still is. */
            setError((shown) => (shown === STOP_FAILED ? shown : null));
            const done = saved.chapters.filter((chapter) => chapter.status === "ready").length;
            const total = saved.chapters.length || outlineChapters.length;
            setStatusLine(`Scribe is writing in the background: ${done} of ${total} chapters done.`);
            continue;
          }
          /* The author's Stop never reached the server: the book is left
             alone until it does (sent again above), or until the author
             presses Stop again or Resume. Waiting to be taken is not
             "stopped", so it does not count as idle. */
          if (saved.continuing && stopUnconfirmed.current) {
            idle = 0;
            wanted = 0;
            setStopPending(true);
            setStatusLine("Your Stop hasn't reached Scribe yet.");
            continue;
          }
          setStopPending(false);
          /* Nobody holds it and it should go on: take it, live, from here.
             Not on the first sighting: at a slice boundary the tab that is
             streaming takes the book within a second or two, so a book still
             waiting on the next look belongs to nobody. A hidden tab waits
             one look longer, so the tab the author is reading goes first.
             Both normally still come before the server's own continuation
             (15 s), and a run the platform cut off (no continuation) is
             still picked up. A refusal comes back to watching, or shows the
             book stopped when the author stopped it meanwhile. */
          if (saved.continuing && autoClaims.current < AUTO_CLAIMS_MAX) {
            idle = 0;
            wanted++;
            if (wanted < (document.visibilityState === "visible" ? 2 : 3)) continue;
            autoClaims.current++;
            void streamGeneration(bookId, freshController(), 0, true, true);
            return;
          }
          wanted = 0;
          idle++;
          if (idle >= 2) {
            setElsewhere(null);
            setStatusLine(regenerating ? "Regeneration paused." : "Generation stopped.");
            /* A Stop that was never heard no longer matters: the book has
               stopped moving anyway, so its warning goes. */
            if (stopUnconfirmed.current) {
              stopUnconfirmed.current = false;
              setError(null);
            }
            if (saved.status === "failed" && saved.error) setError(friendlyError(saved.error));
            return;
          }
        }
      } catch {
        // Left the page, or picked the book up here: nothing to watch any more.
      }
    })();
    return () => watch.abort();
    // streamGeneration and freshController read the latest state through refs;
    // the outline only fills in a total when the server has no chapter rows yet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elsewhere, bookId, busy, regenerating]);

  /* The book is written. Open the studio as soon as the cover is settled —
     arrived or given up — so the reader lands on both at once. A cover that
     drags on does not hold the book hostage: the grace period ends the wait. */
  useEffect(() => {
    if (step !== "done" || !bookId) return;
    if (coverStatus !== "drawing") {
      router.push(`/studio/${bookId}`);
      return;
    }
    const timer = window.setTimeout(() => router.push(`/studio/${bookId}`), COVER_GRACE_MS);
    return () => window.clearTimeout(timer);
  }, [step, coverStatus, bookId, router]);

  /* An idea typed on the landing page waits in sessionStorage while the
     visitor signs up. Take it once, then it is gone — it never travels in a
     URL. It is plain text for the textarea, nothing else. */
  useEffect(() => {
    // Resuming a saved book: a stray landing idea must not overwrite it.
    if (resume) return;
    const pending = takeHandoffIdea();
    if (pending) setIdea(pending);
  }, [resume]);

  const activeChapter = liveChapters[activePosition] ?? liveChapters[0];
  const finalTitle = showCustomTitle ? customTitle.trim() : selectedTitle;
  // The subtitle picked or typed with the title, sent with it to the outline.
  const pickedSubtitle = showCustomTitle
    ? customSubtitle.trim()
    : (titles.find((option) => option.title === selectedTitle)?.subtitle ?? "");

  async function continueFromIdea() {
    const trimmed = idea.trim();
    if (trimmed.length < 8) {
      setError("Tell Scribe a bit more — at least a sentence.");
      return;
    }
    setBusy(true);
    setError(null);
    setStatusLine("Scribe is confirming the format.");
    try {
      const res = await fetch("/api/books/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "format", idea: trimmed }),
      });
      const json = await readReply<{
        formatSlug: string;
        formatName: string;
        reason: string;
        credits: number;
        chapters: string;
      }>(res);
      if (!res.ok) throw new Error(failureCode(res, json));
      setFormatSlug(json.formatSlug ?? "lead-magnet");
      setFormatName(json.formatName ?? "Lead Magnet");
      setFormatReason(json.reason ?? "");
      setCredits(json.credits ?? 25);
      setChapterRange(json.chapters ?? "5–7");
      setStep("format");
    } catch (err) {
      setError(friendlyError(err));
      setStatusLine("Scribe is listening.");
    } finally {
      setBusy(false);
    }
  }

  async function planBook() {
    setBusy(true);
    setError(null);
    setStatusLine("Scribe is confirming your title and outline.");
    try {
      const res = await fetch("/api/books/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "titles",
          idea: idea.trim(),
          formatSlug,
        }),
      });
      const json = await readReply<{ titles: TitleOption[] }>(res);
      if (!res.ok) throw new Error(failureCode(res, json));
      if (!json.titles?.length) throw new Error("suggest_failed");
      setTitles(json.titles);
      setSelectedTitle(json.titles[0].title);
      setStep("titles");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function loadMoreTitles() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/books/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "titles",
          idea: idea.trim(),
          formatSlug,
        }),
      });
      const json = await readReply<{ titles: TitleOption[] }>(res);
      if (!res.ok) throw new Error(failureCode(res, json));
      if (!json.titles?.length) throw new Error("suggest_failed");
      setTitles(json.titles);
      setSelectedTitle(json.titles[0].title);
      setShowCustomTitle(false);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmTitleAndOutline() {
    if (!finalTitle) {
      setError("Pick a title or write your own.");
      return;
    }
    setBusy(true);
    setError(null);
    setStatusLine("Scribe is confirming your title and outline.");
    try {
      const res = await fetch("/api/books/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "outline",
          idea: idea.trim(),
          formatSlug,
          title: finalTitle,
          subtitle: pickedSubtitle,
        }),
      });
      const json = await readReply<{
        outline: {
          title: string;
          subtitle: string;
          chapters: OutlineChapter[];
        };
      }>(res);
      if (!res.ok) throw new Error(failureCode(res, json));
      if (!json.outline) throw new Error("suggest_failed");
      setSubtitle(json.outline.subtitle ?? "");
      setOutlineChapters(json.outline.chapters);
      setSelectedTitle(json.outline.title);
      setStep("outline");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  /* Every new writing request starts here. It is also the author acting
     again after a Stop: an earlier Stop still on its way no longer speaks
     for the page, and one that failed no longer holds the page back. */
  function freshController() {
    generation.current?.abort();
    const controller = new AbortController();
    generation.current = controller;
    stopRequested.current = false;
    stopUnconfirmed.current = false;
    setStopPending(false);
    setStopInFlight(false);
    stopSeq.current++;
    return controller;
  }

  /* The page is no longer writing: say what is saved, and offer to go on. */
  function showStopped(where: Elsewhere | null) {
    liveRun.current = null;
    setBusy(false);
    setStopped(true);
    setElsewhere(where);
    // Until the next look at the book says otherwise.
    setStopPending(false);
    setWritingLabel("");
    setLiveChapters((prev) =>
      prev.map((chapter) =>
        chapter.status === "writing" ? { ...chapter, status: "pending", body: "" } : chapter,
      ),
    );
    setStatusLine(
      where === "running"
        ? "Scribe is still writing."
        : stopInFlight.current
          ? "Stopping…"
          : regenerating
            ? "Regeneration paused."
            : "Generation stopped.",
    );
  }

  /* Tells the server to stop the book, and only calls it stopped once the
     server has heard it. If it never does, the page goes back to watching
     the book (which may well go on), says so, and keeps the Stop button;
     it does not pick the book up on its own until the author acts again. */
  async function confirmStop(id: string, attempt?: string) {
    const seq = ++stopSeq.current;
    setStopInFlight(true);
    // Retries end as soon as a later Stop, or a Resume, speaks for the page.
    const heard = await stopOnServer(id, attempt, () => seq === stopSeq.current);
    if (seq !== stopSeq.current) return;
    setStopInFlight(false);
    if (heard) {
      stopUnconfirmed.current = false;
      setStatusLine(regenerating ? "Regeneration paused." : "Generation stopped.");
      return;
    }
    stopUnconfirmed.current = true;
    stopFailedAt.current = Date.now();
    showStopped("running");
    setError(STOP_FAILED);
  }

  /* Streams one generation run for an existing book. A resume calls this
     again on the same id: the server replays the chapters already written
     and only pays for the rest. Until `retryUntil`, "still being written"
     is answered by asking again (a run that was just stopped or cut off is
     letting go of the book); `waiting` keeps that status line in place.
     `auto`: nobody clicked. The page is carrying on a book that goes on
     anyway (the next slice at a boundary, a book picked up on opening or
     while watching). The server then takes the book only if it should
     still go on, never over the author's Stop; and if the request is lost
     on the way, the page watches the book rather than report an error. */
  async function streamGeneration(
    id: string,
    controller: AbortController,
    retryUntil = 0,
    waiting = false,
    auto = false,
  ) {
    setBusy(true);
    setError(null);
    setStopped(false);
    setElsewhere(null);
    if (!waiting) setStatusLine(writingLine);
    setStep("writing");

    /* Named before it is sent: a Stop in the second it takes the server to
       start this run must still reach it. */
    const attempt = newRequestId();
    liveRun.current = { id, attempt };
    /* The stream's watchdog, once the server has taken the book: a stream
       silent past STREAM_SILENCE_MS (no chapter text, not even the server's
       ping) is dead, and the page watches the book instead. */
    let silenceCheck: number | undefined;
    lastByteAt.current = Date.now();
    /* Set once the server has taken the book for this request. Before
       that, a lost request means nothing is being written for it. */
    let accepted = false;

    try {
      const generateRes = await fetch(`/api/books/${id}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(auto ? { attempt, auto: true } : { attempt }),
        signal: controller.signal,
      });
      if (!generateRes.ok || !generateRes.body) {
        // Refused: no run of this page's is going on.
        if (liveRun.current?.attempt === attempt) liveRun.current = null;
        const code = failureCode(generateRes, await readReply(generateRes));
        if (code === "already_generating" && Date.now() < retryUntil) {
          setStatusLine("Picking up where Scribe stopped…");
          await pause(RESTART_POLL_MS, controller.signal);
          await streamGeneration(id, controller, retryUntil, true, auto);
          return;
        }
        /* The author stopped this book (here, in another tab, or before
           this page's view of it was restored by the Back button), or it
           should not go on by itself any more. That is not an error: the
           page shows the book stopped, with Resume. */
        if (code === "stopped") {
          showStopped(null);
          return;
        }
        // Finished meanwhile (another tab, or the last slice): the studio has it.
        if (code === "already_written") {
          liveRun.current = null;
          setBusy(false);
          setWritingLabel("");
          setStatusLine("Scribe finished your book.");
          setStep("done");
          return;
        }
        throw new Error(code);
      }
      // The server has taken the book for this request.
      accepted = true;
      setStatusLine(writingLine);
      setWritingLabel("");
      silenceCheck = window.setInterval(() => {
        if (Date.now() - lastByteAt.current > STREAM_SILENCE_MS && liveRun.current?.attempt === attempt) {
          reattach.current = true;
          liveRun.current = null;
          controller.abort();
        }
      }, WATCH_POLL_MS);

      const reader = generateRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      /* Set by a terminal event. A stream that ends without one was cut
         (platform timeout, crash): without this the screen spun forever. */
      let settled = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        lastByteAt.current = Date.now();
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const lines = part.split("\n");
          const eventLine = lines.find((line) => line.startsWith("event:"));
          const dataLine = lines.find((line) => line.startsWith("data:"));
          if (!eventLine || !dataLine) continue;
          const event = eventLine.slice(6).trim();
          const data = JSON.parse(dataLine.slice(5).trim()) as Record<
            string,
            unknown
          >;

          /* The plan the server is writing from. A resumed book may have had
             no chapter rows when the page opened: without this, every event
             below mapped over an empty list and nothing showed for minutes. */
          if (event === "outline") {
            const planned = (Array.isArray(data.chapters) ? data.chapters : []).map(
              (chapter: { title?: unknown; summary?: unknown } | null) => ({
                title: String(chapter?.title ?? ""),
                summary: String(chapter?.summary ?? ""),
              }),
            );
            if (planned.length > 0) {
              setOutlineChapters(planned);
              setLiveChapters((prev) =>
                planned.map((chapter, position): LiveChapter => {
                  const known = prev.find((item) => item.position === position);
                  return known && known.status === "ready" && known.title === chapter.title
                    ? known
                    : { position, title: chapter.title, body: "", status: "pending" };
                }),
              );
            }
            if (typeof data.title === "string" && data.title) setSelectedTitle(data.title);
            if (typeof data.subtitle === "string") setSubtitle(data.subtitle);
          }

          if (event === "chapter_start") {
            const position = Number(data.position);
            setActivePosition(position);
            setWritingLabel(`Writing chapter ${position + 1}`);
            setLiveChapters((prev) =>
              prev.map((chapter) =>
                chapter.position === position
                  ? {
                      ...chapter,
                      title: String(data.title ?? chapter.title),
                      status: "writing",
                      body: "",
                    }
                  : chapter,
              ),
            );
          }

          if (event === "chapter_delta") {
            const position = Number(data.position);
            const delta = String(data.delta ?? "");
            setActivePosition(position);
            setLiveChapters((prev) =>
              prev.map((chapter) =>
                chapter.position === position
                  ? {
                      ...chapter,
                      body: chapter.body + delta,
                      status: "writing",
                    }
                  : chapter,
              ),
            );
          }

          if (event === "chapter_done") {
            const position = Number(data.position);
            setLiveChapters((prev) =>
              prev.map((chapter) =>
                chapter.position === position
                  ? {
                      ...chapter,
                      title: String(data.title ?? chapter.title),
                      body: String(data.body ?? chapter.body),
                      status: "ready",
                    }
                  : chapter,
              ),
            );
          }

          if (event === "done") {
            settled = true;
            liveRun.current = null;
            setStep("done");
            setStatusLine(regenerating ? "Scribe finished the new version." : "Scribe finished your book.");
            setBusy(false);
            setWritingLabel("");
          }

          /* The server writes a few chapters per call; it asks us to call
             again for the next slice. Same book, same controller, no pause
             visible to the reader. The server would also go on by itself a
             few seconds later; calling at once keeps the text live here.
             Automatic: a Stop that lands at the boundary (from another tab)
             wins over this call. */
          if (event === "paused") {
            setStatusLine(
              `${writingLine} (${Number(data.nextPosition) + 1} of ${Number(data.total)})`,
            );
            void streamGeneration(id, controller, 0, false, true);
            return;
          }

          /* The run was stopped from somewhere else: Stop pressed in another
             tab or window. This page is not writing it any more. */
          if (event === "stopped") {
            settled = true;
            showStopped("stopped");
            return;
          }

          if (event === "error") {
            // The server sends a code; its raw provider message stays in its log.
            throw new StreamError(String(data.code ?? data.message ?? "generation_failed"), data);
          }
        }
      }
      if (!settled) throw new Error("connection_lost");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        /* This page stopped reading a stream that went quiet (or one it
           came back to): the server writes on, so watch the book. */
        if (reattach.current) {
          reattach.current = false;
          showStopped("running");
          return;
        }
        // Unmount: the reader has already left, so say nothing.
        if (!stopRequested.current) return;
        /* The Stop button: keep the page. It says "Stopping…" until the
           server has heard the Stop (confirmStop), then what is saved. */
        showStopped(null);
        return;
      }
      /* The connection dropped. Once the server has taken the book, or when
         the book goes on anyway (the next slice, a book picked up on its
         own: the server's continuation or the watch takes it), the writing
         goes on whatever the page does: calling again at once would only be
         refused, so the book is watched, its chapters show up as they are
         saved, and if it stops moving the watch picks it up. A request the
         author started that never reached the server (no signal at the
         click) started nothing: the page must not say Scribe is writing,
         so it falls through to the error below, with Resume. */
      const dropped =
        err instanceof TypeError || (err instanceof Error && err.message === "connection_lost");
      if (dropped && (accepted || auto)) {
        showStopped("running");
        return;
      }
      /* The same holds for an automatic call refused for a passing reason
         (the server stumbled, the session expired in a background tab): the
         book goes on anyway, through the server's continuation or the
         watch, so the page follows it rather than call it stopped. The
         reason still shows, until the book is seen moving. "rate_limited"
         is not one of them: the continuation is refused by the same
         hourly limit, so nothing will write the book. */
      if (auto && !accepted && err instanceof Error && TRANSIENT_REFUSALS.has(err.message)) {
        showStopped("running");
        setError(friendlyError(err));
        return;
      }
      liveRun.current = null;
      setBusy(false);
      setWritingLabel("");
      /* Someone else has the book: the banner says so and shows its
         chapters as they are saved. */
      if (err instanceof Error && err.message === "already_generating") {
        showStopped("running");
        return;
      }
      /* A regeneration never goes back to the outline (it is fixed): any
         refusal or failure leaves the writing screen, paused, with its own
         way out. A failure the server rolled back says so. */
      if (regenerating) {
        showStopped(null);
        if (err instanceof StreamError && err.detail.regen === true) {
          setRegenEnd(
            err.detail.restored === true
              ? { kind: "restored", refunded: Number(err.detail.refunded ?? 0) }
              : { kind: "failed" },
          );
          setStatusLine("The regeneration couldn't finish.");
          return;
        }
        setError(friendlyError(err));
        return;
      }
      /* The book exists from here on: the page never goes back to the
         outline step, it stays on the book, paused, with Resume. */
      showStopped(null);
      setError(friendlyError(err));
    } finally {
      window.clearInterval(silenceCheck);
    }
  }

  /* Stop: the whole book, whoever writes it (this page, another tab, or
     the server going on by itself), also from the watching banner. */
  function stopGeneration() {
    stopRequested.current = true;
    reattach.current = false;
    setError(null);
    const run = liveRun.current;
    liveRun.current = null;
    /* The aborted request alone never reaches the server: tell it. With
       this page's request id, a request still on its way never starts.
       Sent first, so the page says "Stopping…" (with no Resume) until it
       is heard. */
    const id = run?.id ?? bookId;
    if (id) void confirmStop(id, run?.attempt);
    generation.current?.abort();
    // Watching only (nothing of this page's to abort): say so here.
    if (!busy) showStopped(null);
  }

  /* The welcome cover: one cover drawn from the outline alone, in a request
     of its own, while the chapters are being written. Its failure is its
     own: it never touches the writing, its error never reaches `error`. */
  async function startWelcomeCover(id: string) {
    if (coverStatus === "drawing" || coverStatus === "ready") return;
    coverRequest.current?.abort();
    const controller = new AbortController();
    coverRequest.current = controller;
    setCoverStatus("drawing");
    try {
      const res = await fetch(`/api/books/${id}/cover/welcome`, {
        method: "POST",
        signal: controller.signal,
      });
      const json = await readReply<{ candidate: { url?: string | null }; pending: boolean }>(res);
      /* Another request is still drawing it (the author left and came back
         while it was being drawn): it lands in the studio, not drawn twice. */
      if (res.status === 202 || json.pending) {
        setCoverStatus("elsewhere");
        return;
      }
      if (!res.ok || !json.candidate?.url) throw new Error("cover_failed");
      setCoverUrl(json.candidate.url);
      setCoverStatus("ready");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setCoverStatus("failed");
    }
  }

  /* The welcome cover, for a book that has none yet. A resumed book that
     already has one (the welcome cover, or covers from the studio) never
     asks for another. */
  function welcomeCoverIfMissing(id: string) {
    if (resume?.hasCover || resume?.regenerating) return;
    void startWelcomeCover(id);
  }

  async function resumeGeneration() {
    if (!bookId) return;
    setRegenEnd(null);
    welcomeCoverIfMissing(bookId);
    await streamGeneration(bookId, freshController(), Date.now() + RESTART_WAIT_MS);
  }

  /* What the page does on its own when it opens, exactly once. Deferred,
     and the timer cleared on cleanup, so a development double mount never
     starts a run only to abort it.
     - The studio has just armed (and charged) a regeneration and sent the
       author here: start writing at once. The address then drops start=1,
       so a reload shows the paused screen instead of starting again.
     - The book should go on by itself and nobody holds it (a hand-over
       nobody picked up, a run the platform cut off, a paid book whose tab
       closed before the first chapter): pick it up here, live, as an
       automatic call, so the server refuses it if the author has stopped
       the book since this view was made (the Back button restores a page
       as it was). A refusal (someone else was quicker) just leaves the page
       watching. A tab opened in the background leaves it to the watch
       loop, which lets a tab the author is reading go first.
     - The server is writing it in the background: only the welcome cover,
       if the book has none yet. */
  useEffect(() => {
    if (!resume || autoStarted.current) return;
    const regenStart = Boolean(resume.autoStart && resume.regenerating && !resume.running);
    const goOn = !resume.running && Boolean(resume.continuing);
    const coverOnly = resume.running && !resume.regenerating;
    if (!regenStart && !goOn && !coverOnly) return;
    const timer = window.setTimeout(() => {
      autoStarted.current = true;
      if (coverOnly) {
        welcomeCoverIfMissing(resume.id);
        return;
      }
      if (regenStart) window.history.replaceState(null, "", `/create?resume=${resume.id}`);
      setRegenEnd(null);
      welcomeCoverIfMissing(resume.id);
      if (regenStart) {
        void streamGeneration(resume.id, freshController(), Date.now() + RESTART_WAIT_MS);
      } else if (document.visibilityState === "visible") {
        autoClaims.current++;
        void streamGeneration(resume.id, freshController(), 0, true, true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
    // streamGeneration reads the latest state through refs; the guard keeps it to one start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume]);

  /* Ends a regeneration that is not running. Paused: the chapters already
     rewritten keep their new text, the others get theirs back. Failed (its
     automatic rollback could not run): put back exactly as it was and
     refunded. A run that is still letting go of the book is asked to stop
     first, then the server is asked again every few seconds. */
  async function endRegeneration() {
    if (!bookId || cancelling) return;
    setCancelling(true);
    setError(null);
    stopRequested.current = true;
    const run = liveRun.current;
    liveRun.current = null;
    generation.current?.abort();
    /* A Stop the server never heard leaves any run on the book writing:
       the regeneration is not ended under it. The author is told, and the
       button works again. */
    if (!(await stopOnServer(bookId, run?.attempt))) {
      setError("Scribe couldn't be stopped, so the regeneration wasn't cancelled. Check your connection, then try again.");
      setCancelling(false);
      return;
    }
    const giveUpAt = Date.now() + RESTART_WAIT_MS;
    try {
      while (true) {
        const res = await fetch(`/api/books/${bookId}/regenerate`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const json = await readReply<{ restored: boolean; kept: number; refunded: number }>(res);
        if (res.ok) {
          setRegenEnd(
            json.restored
              ? { kind: "restored", refunded: Number(json.refunded ?? 0) }
              : { kind: "cancelled", kept: Number(json.kept ?? 0), refunded: Number(json.refunded ?? 0) },
          );
          setStatusLine(json.restored ? "Your book is back as it was." : "Regeneration cancelled.");
          return;
        }
        const code = failureCode(res, json);
        if (code === "generating" && Date.now() < giveUpAt) {
          setStatusLine("Waiting for Scribe to stop…");
          await new Promise((resolve) => window.setTimeout(resolve, RESTART_POLL_MS));
          continue;
        }
        if (code === "not_regenerating") {
          router.push(`/studio/${bookId}`);
          return;
        }
        setError(friendlyError(code));
        return;
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setCancelling(false);
    }
  }

  async function buildBook() {
    // A book that was stopped picks up where it left off; no second copy.
    if (bookId) {
      welcomeCoverIfMissing(bookId);
      await streamGeneration(bookId, freshController(), Date.now() + RESTART_WAIT_MS);
      return;
    }
    // A second click before the screen has caught up does nothing.
    if (building.current) return;
    building.current = true;

    setBusy(true);
    setError(null);
    setStatusLine("Scribe is writing your book…");
    setStep("writing");
    setLiveChapters(
      outlineChapters.map((chapter, index) => ({
        position: index,
        title: chapter.title,
        body: "",
        status: "pending",
      })),
    );

    const controller = freshController();

    let id: string;
    try {
      /* Not tied to the Stop button: once sent, the server creates (and
         charges for) the book whatever the page does, so the page waits for
         its id rather than lose track of a paid book. */
      const createRes = await fetch("/api/books", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: requestIdFor({ idea: idea.trim(), formatSlug, title: finalTitle, subtitle, outline: outlineChapters }),
          idea: idea.trim(),
          formatSlug,
          title: finalTitle,
          subtitle,
          author: author.trim().slice(0, COVER_AUTHOR_MAX),
          outline: {
            title: finalTitle,
            subtitle,
            chapters: outlineChapters,
          },
        }),
      });
      const createJson = await readReply<{ book: { id: string }; balance: number }>(createRes);
      if (typeof createJson.balance === "number") setBalance(createJson.balance);
      if (!createRes.ok || !createJson.book?.id) {
        const code = failureCode(createRes, createJson);
        /* The server answered and made no book (its charge was refunded):
           the next try is a new request. A network cut keeps the same id,
           since the book may exist. */
        if (code === "create_failed" || code === "request_spent") creationId.current = newRequestId();
        throw new Error(code === "request_spent" ? "create_failed" : code);
      }
      id = createJson.book.id;
    } catch (err) {
      building.current = false;
      // The page was left meanwhile: nobody to tell.
      if (controller.signal.aborted && !stopRequested.current) return;
      setBusy(false);
      setError(friendlyError(err));
      setStep("outline");
      setStatusLine("Scribe is ready when you are.");
      return;
    }

    /* Left the page while the book was being created (inside the app, so
       this code still runs): the book is saved and paid for, so it is
       started anyway, its cover too. The server writes it on its own and it
       waits on the dashboard. The stream is not read: nobody is here.
       Automatic, like every call nobody clicked: it never starts a book
       the author has stopped meanwhile. */
    if (controller.signal.aborted && !stopRequested.current) {
      void fetch(`/api/books/${id}/cover/welcome`, { method: "POST" }).catch(() => {});
      void fetch(`/api/books/${id}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attempt: newRequestId(), auto: true }),
      })
        .then((res) => res.body?.cancel())
        .catch(() => {});
      return;
    }

    setBookId(id);
    /* The address now names the book, so a reload, a phone reopening the
       tab, or the back button comes back to it, not to a blank page or the
       free-plan wall. The native call does not re-render the page, so the
       writing goes on. */
    window.history.replaceState(null, "", `/create?resume=${id}`);

    /* Stop was pressed while the book was being created: it exists, nothing
       is written yet. The server is told too, so the book never starts
       itself later (a paid book nobody started otherwise goes on when it is
       opened). If the server never hears it, the page says so and keeps
       the Stop button, exactly as for a Stop during the writing. */
    if (stopRequested.current) {
      const stop = confirmStop(id);
      showStopped(null);
      await stop;
      return;
    }

    // Two independent requests from here: the cover and the chapters.
    void startWelcomeCover(id);
    await streamGeneration(id, controller);
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="overflow-hidden rounded-3xl border border-border/70 bg-background shadow-[0_12px_40px_rgba(0,0,0,0.06)]">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-5 py-4">
          <p className="font-display text-sm">
            <span className="font-bold">Scribe</span>{" "}
            <span className="font-medium text-muted-foreground">
              your AI book agent
            </span>
          </p>
          <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <span
              className="size-2 shrink-0 rounded-full bg-primary"
              aria-hidden="true"
            />
            {statusLine}
          </p>
        </div>

        <div className="space-y-5 p-5 sm:p-6">
          {step === "idea" ? (
            <>
              <div>
                <p className="font-display text-lg font-bold">
                  Hi, I&apos;m Scribe. Let&apos;s make your book.
                </p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  Tell me what it&apos;s about in a sentence or two. I&apos;ll
                  pick the best format, plan the chapters and write the whole
                  thing, chapter by chapter, then open the finished book in
                  your studio
                  {wallet.plan === "pro"
                    ? ", ready to edit and export."
                    : ", ready to read and edit."}{" "}
                  A short guide takes a few minutes; a long book takes longer.
                </p>
              </div>

              <div className="rounded-2xl border-2 border-primary/40 bg-[#f7f5f1]/40 p-3">
                <textarea
                  rows={4}
                  value={idea}
                  onChange={(event) => setIdea(event.target.value)}
                  placeholder='e.g. "A step-by-step guide to growing your first vegetable garden"'
                  className="w-full resize-none bg-transparent px-2 py-1 text-sm outline-none"
                />
                <p className="px-2 pt-1 text-right text-[11px] text-muted-foreground">
                  {idea.trim().length} characters
                </p>
              </div>

              <div className="flex flex-wrap gap-3 text-xs font-semibold text-muted-foreground">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setIdea(example)}
                    className="cursor-pointer rounded-full bg-muted px-3 py-1.5 hover:text-foreground"
                  >
                    {example.slice(0, 42)}…
                  </button>
                ))}
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={continueFromIdea}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary disabled:opacity-60"
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <>
                      Continue
                      <ArrowRight className="size-4" />
                    </>
                  )}
                </button>
              </div>
            </>
          ) : null}

          {step !== "idea" ? (
            <div className="flex items-start justify-end gap-3">
              {/* The idea is rendered as text, nothing more: React escapes it
                  and it never reaches an instruction of any kind here. */}
              <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-muted px-4 py-3 text-sm">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Your idea
                </p>
                <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {idea}
                </p>
                {step === "format" ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowFormatPicker(false);
                      setStep("idea");
                      setStatusLine("Scribe is listening.");
                    }}
                    className="mt-2 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary-strong hover:underline"
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                    Edit idea
                  </button>
                ) : null}
              </div>
              <span className="mt-1 shrink-0 rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                You
              </span>
            </div>
          ) : null}

          {step === "format" ? (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Scribe
              </p>
              <div className="mt-2 rounded-2xl rounded-tl-md border border-border/80 bg-background p-4 sm:p-5">
                <p className="font-display text-base font-bold">
                  Got it — this looks like a {formatName}.
                </p>
                {formatReason ? (
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {formatReason}
                  </p>
                ) : null}

                <div className="mt-4 rounded-xl border border-primary/30 bg-primary-soft px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm">
                      <span className="text-muted-foreground">Format:</span>{" "}
                      <span className="font-semibold">{formatName}</span>{" "}
                      <span className="text-muted-foreground">
                        · {chapterRange} chapters
                      </span>
                    </p>
                    <button
                      type="button"
                      aria-expanded={showFormatPicker}
                      onClick={() => setShowFormatPicker((open) => !open)}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary-strong hover:underline"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                      Not this? Change it
                    </button>
                  </div>

                  {showFormatPicker ? (
                    <div
                      role="radiogroup"
                      aria-label="Pick the format"
                      className="mt-3 grid gap-2 sm:grid-cols-2"
                    >
                      {ebookFormats.map((format) => (
                        <FormatCard
                          key={format.slug}
                          format={format}
                          selected={format.slug === formatSlug}
                          disabled={busy}
                          onSelect={() => {
                            setFormatSlug(format.slug);
                            setFormatName(format.name);
                            setCredits(format.credits);
                            setChapterRange(format.chapters);
                          }}
                        />
                      ))}
                    </div>
                  ) : null}

                  <p className="mt-2 text-xs text-muted-foreground">
                    Language: English (default)
                  </p>
                </div>

                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={planBook}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary disabled:opacity-60"
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <>
                        <Sparkles className="size-4" />
                        Looks good — plan my book
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {(step === "titles" ||
            step === "outline" ||
            step === "writing" ||
            step === "done") && (
            <div className="flex flex-wrap gap-2 text-xs font-semibold">
              <span className="rounded-full bg-muted px-3 py-1">{formatName}</span>
              <span className="rounded-full bg-muted px-3 py-1">English</span>
            </div>
          )}

          {step === "titles" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Waiting for you to pick a title.
              </p>
              <div className="rounded-2xl border border-border/80 p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    Pick the title you&apos;ll publish under
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCustomTitle((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary-strong"
                  >
                    <Pencil className="size-3.5" />
                    Write your own
                  </button>
                </div>

                {showCustomTitle ? (
                  <div className="mb-3 space-y-2">
                    <input
                      value={customTitle}
                      onChange={(event) => setCustomTitle(event.target.value)}
                      placeholder="Your title"
                      aria-label="Your title"
                      className="w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                    <input
                      value={customSubtitle}
                      onChange={(event) => setCustomSubtitle(event.target.value)}
                      placeholder="Subtitle (optional)"
                      aria-label="Subtitle (optional)"
                      className="w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                  </div>
                ) : (
                  <div className="space-y-2">
                    {titles.map((option) => (
                      <button
                        key={option.title}
                        type="button"
                        onClick={() => setSelectedTitle(option.title)}
                        className={`w-full cursor-pointer rounded-xl border px-4 py-3 text-left transition-colors ${
                          selectedTitle === option.title
                            ? "border-foreground bg-primary/15"
                            : "border-border hover:border-primary/40"
                        }`}
                      >
                        <p className="font-display text-sm font-bold">
                          {option.title}
                        </p>
                        {option.subtitle ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            {option.subtitle}
                          </p>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={loadMoreTitles}
                  className="mt-3 text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  Show me 3 more
                </button>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={confirmTitleAndOutline}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary disabled:opacity-60"
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <>
                      Continue with this title
                      <ArrowRight className="size-4" />
                    </>
                  )}
                </button>
              </div>
            </>
          ) : null}

          {step === "outline" ? (
            <>
              <div className="rounded-2xl border border-border/80 p-4">
                <ChecklistRow done label="Read your idea">
                  <span className="italic text-muted-foreground">{idea}</span>
                </ChecklistRow>
                <ChecklistRow done label="Title">
                  <span className="font-semibold">{finalTitle}</span>
                  {subtitle ? (
                    <span className="mt-0.5 block text-muted-foreground">{subtitle}</span>
                  ) : null}
                </ChecklistRow>
                <ChecklistRow done label={`Outlined ${outlineChapters.length} chapters`}>
                  <ol className="mt-2 space-y-2">
                    {outlineChapters.map((chapter, index) => (
                      <li key={`${chapter.title}-${index}`} className="text-sm">
                        <span className="font-semibold">
                          {index + 1}. {chapter.title}
                        </span>
                        <p className="text-xs text-muted-foreground">
                          {chapter.summary}
                        </p>
                      </li>
                    ))}
                  </ol>
                </ChecklistRow>
              </div>

              <div className="rounded-2xl border border-border/80 p-4">
                <label htmlFor="scribe-author" className="text-xs font-bold uppercase tracking-wide">
                  Author name on the cover
                </label>
                <input
                  id="scribe-author"
                  value={author}
                  maxLength={COVER_AUTHOR_MAX}
                  onChange={(event) => setAuthor(event.target.value)}
                  placeholder="Your name or pen name, exactly as it should appear"
                  className="mt-2 w-full rounded-xl border border-border px-3 py-2 text-sm outline-none focus:border-primary"
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  Drawn on the cover and printed on the title page. You can change it later in the studio.
                </p>
              </div>

              <p className="text-xs text-muted-foreground">
                Scribe writes the {outlineChapters.length} chapters one after
                another, about a minute each. You can leave this page or lock
                your phone: Scribe keeps writing in the background, and your
                book waits on your dashboard.
              </p>

              {bookId ? null : wallet.plan === "pro" ? (
                <div
                  className={`rounded-2xl border px-4 py-3 text-sm ${
                    balance < credits ? "border-destructive/40 bg-background" : "border-primary/30 bg-primary-soft"
                  }`}
                >
                  <p>
                    This book uses <span className="font-bold">{credits} credits</span>. You have{" "}
                    <span className="font-bold tabular-nums">{balance.toLocaleString("en-US")}</span>.
                  </p>
                  {balance < credits ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Not enough for this format.{" "}
                      <a href="/account?tab=plan#change-tier" className="font-semibold text-foreground underline underline-offset-4">
                        Move up a tier
                      </a>{" "}
                      or wait for your renewal, when your balance is reset.
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm">
                  This is your <span className="font-bold">free book</span>: written end to end and yours to read
                  in full. Exports come with Pro.
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || (!bookId && wallet.plan === "pro" && balance < credits)}
                  onClick={buildBook}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary disabled:opacity-60"
                >
                  Build my book
                  <ArrowRight className="size-4" />
                </button>
              </div>
            </>
          ) : null}

          {step === "writing" || step === "done" ? (
            <>
              <p className="text-sm">
                {regenerating ? "Rewriting" : "Building"} <span className="font-semibold">{finalTitle}</span> —{" "}
                {outlineChapters.length} chapters
                {regenerating ? ", from the same outline." : ". Watch it come together below."}
              </p>

              <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
                <div className="space-y-3">
                <CoverSlot status={coverStatus} url={coverUrl} title={finalTitle} />
                <ol className="space-y-2 rounded-2xl border border-border/80 p-3 text-sm">
                  <li className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                    <Check className="size-3.5" /> Read your idea
                  </li>
                  <li className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                    <Check className="size-3.5" /> Outlined{" "}
                    {outlineChapters.length} chapters
                  </li>
                  {liveChapters.map((chapter) => (
                    <li key={chapter.position}>
                      <button
                        type="button"
                        onClick={() => setActivePosition(chapter.position)}
                        className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-xs ${
                          activePosition === chapter.position
                            ? "bg-primary/15 font-semibold"
                            : "text-muted-foreground"
                        }`}
                      >
                        {chapter.status === "ready" ? (
                          <Check className="mt-0.5 size-3.5 text-emerald-700" />
                        ) : chapter.status === "writing" ? (
                          <Loader2 className="mt-0.5 size-3.5 animate-spin text-primary" />
                        ) : (
                          <span className="mt-0.5 size-3.5 rounded-full border border-border" />
                        )}
                        <span>
                          {chapter.status === "writing"
                            ? `Writing chapter ${chapter.position + 1}`
                            : chapter.title}
                        </span>
                      </button>
                    </li>
                  ))}
                </ol>
                </div>

                <article className="min-h-72 rounded-2xl border border-foreground/80 bg-[#fffdf8] p-5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-primary-strong">
                    Chapter {(activeChapter?.position ?? 0) + 1}
                  </p>
                  <h3 className="mt-1 font-display text-lg font-bold">
                    {activeChapter?.title}
                  </h3>
                  <div className="mt-4">
                    <MarkdownBody
                      content={
                        activeChapter?.body ||
                        (activeChapter?.status === "writing"
                          ? "_Scribe is writing this page…_"
                          : "")
                      }
                    />
                  </div>
                </article>
              </div>

              {step === "done" ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm"
                >
                  <span className="inline-flex items-center gap-2 font-medium">
                    {coverStatus === "drawing" ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                        Your book is written. Finishing the cover…
                      </>
                    ) : (
                      <>
                        <Check className="size-3.5 text-emerald-700" aria-hidden="true" />
                        {regenerating
                          ? "Scribe finished the new version. Opening the studio…"
                          : "Your book is ready. Opening the studio…"}
                      </>
                    )}
                  </span>
                  {bookId ? (
                    <button
                      type="button"
                      onClick={() => router.push(`/studio/${bookId}`)}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong"
                    >
                      Open the studio
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ) : regenerating && regenEnd ? (
                <RegenEndPanel
                  end={regenEnd}
                  busy={busy || cancelling}
                  onStudio={() => bookId && router.push(`/studio/${bookId}`)}
                  onRetry={() => void resumeGeneration()}
                  onRestore={() => void endRegeneration()}
                />
              ) : stopped && stopping ? (
                /* Not "stopped" yet, and no Resume: the server has not
                   heard the Stop. It either does (the stopped banner), or
                   the page says it could not stop the book and keeps Stop. */
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm font-medium"
                >
                  <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  Stopping Scribe…
                </div>
              ) : regenerating && stopped && !elsewhere ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm"
                >
                  <span className="font-medium">
                    Regeneration paused — the chapters already rewritten are saved.
                  </span>
                  <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                    <button
                      type="button"
                      disabled={busy || cancelling}
                      onClick={() => void endRegeneration()}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:border-foreground disabled:opacity-60 sm:w-auto"
                    >
                      {cancelling ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                      Cancel and keep the old text
                    </button>
                    <button
                      type="button"
                      disabled={busy || cancelling}
                      onClick={() => void resumeGeneration()}
                      className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong disabled:opacity-60 sm:w-auto"
                    >
                      {busy ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <>
                          Resume regeneration
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  </span>
                </div>
              ) : stopped ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm"
                >
                  <span className="font-medium">
                    {elsewhere === "running"
                      ? stopPending
                        ? "Nobody is writing this book right now, but your Stop hasn't reached Scribe yet. Press Stop again."
                        : error === STOP_FAILED
                          ? "Scribe may still be writing this book: your Stop hasn't reached it yet. Press Stop again before you close this page."
                          : "Scribe is writing this book in the background. Finished chapters appear here as they are saved, and you can close this page at any time."
                      : elsewhere === "stopped"
                        ? "Writing was stopped from another tab or window. Your finished chapters are saved."
                        : "Writing stopped — your finished chapters are saved."}
                  </span>
                  {elsewhere === "running" ? (
                    /* Stop reaches the run wherever it is (another tab, the
                       server writing on its own): the whole book stops. */
                    <button
                      type="button"
                      onClick={stopGeneration}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:border-destructive/40 hover:text-destructive"
                    >
                      <Square className="size-3 fill-current" aria-hidden="true" />
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={resumeGeneration}
                      className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong disabled:opacity-60"
                    >
                      {busy ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <>
                          Resume writing
                          <ArrowRight className="size-3.5" aria-hidden="true" />
                        </>
                      )}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  {regenerating ? (
                    <span />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setStep("outline")}
                      className="font-semibold hover:text-foreground"
                    >
                      Back to outline
                    </button>
                  )}
                  <span className="inline-flex items-center gap-3 font-semibold">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                      {writingLabel || "Scribe is working…"}
                    </span>
                    {busy ? (
                      <button
                        type="button"
                        onClick={stopGeneration}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground hover:border-destructive/40 hover:text-destructive"
                      >
                        <Square className="size-3 fill-current" aria-hidden="true" />
                        Stop
                      </button>
                    ) : null}
                  </span>
                </div>
              )}
            </>
          ) : null}

          {error ? (
            <p className="text-sm font-medium text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * How a regeneration ended when it did not simply finish: put back and
 * refunded, failed with the book still paid (try again, or restore and
 * refund), or cancelled by the author.
 */
function RegenEndPanel({
  end,
  busy,
  onStudio,
  onRetry,
  onRestore,
}: {
  end: RegenEnd;
  busy: boolean;
  onStudio: () => void;
  onRetry: () => void;
  onRestore: () => void;
}) {
  const studioButton = (
    <button
      type="button"
      onClick={onStudio}
      className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong sm:w-auto"
    >
      Back to the studio
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </button>
  );
  if (end.kind === "failed") {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/40 bg-background px-4 py-3 text-sm"
      >
        <span className="font-medium">
          The regeneration couldn&apos;t finish. Try again for free, or put your book back as it was and get your
          credits back.
        </span>
        <span className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <button
            type="button"
            disabled={busy}
            onClick={onRestore}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-border bg-background px-4 py-2 text-xs font-semibold text-foreground hover:border-foreground disabled:opacity-60 sm:w-auto"
          >
            Restore my book and refund
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onRetry}
            className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-4 py-2 text-xs font-extrabold text-on-primary hover:bg-primary-strong disabled:opacity-60 sm:w-auto"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : "Try again (free)"}
          </button>
        </span>
      </div>
    );
  }
  const message =
    end.kind === "ended"
      ? "Scribe has stopped working on this book. Open the studio to see where it stands."
      : end.kind === "restored"
      ? end.refunded > 0
        ? `The regeneration couldn't finish. Your book is back exactly as it was, and your ${end.refunded} credits are back.`
        : "The regeneration couldn't finish. Your book is back exactly as it was; the credits had already expired with your last renewal."
      : `Cancelled. ${end.kept} ${end.kept === 1 ? "chapter keeps its" : "chapters keep their"} new text, the rest are back as they were.${
          end.refunded > 0 ? ` Scribe hadn't started, so your ${end.refunded} credits are back.` : ""
        }`;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm"
    >
      <span className="font-medium">{message}</span>
      {studioButton}
    </div>
  );
}

/**
 * The cover's place beside the chapters: a waiting frame while it is drawn,
 * the picture the moment it lands. This is the best moment of the product,
 * so the arrival gets a little ceremony and a failure gets a whisper.
 */
function CoverSlot({
  status,
  url,
  title,
}: {
  status: CoverStatus;
  url: string | null;
  title: string;
}) {
  const [loaded, setLoaded] = useState(false);

  if (status === "ready" && url) {
    return (
      <figure className="rounded-2xl border border-border/80 p-3">
        <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={`Cover of ${title}`}
            onLoad={() => setLoaded(true)}
            className={`h-full w-full object-cover transition-all duration-700 ease-out ${
              loaded ? "scale-100 opacity-100" : "scale-[1.04] opacity-0"
            }`}
          />
        </div>
        <figcaption className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
          <Check className="size-3.5" aria-hidden="true" />
          Your cover is here
        </figcaption>
      </figure>
    );
  }

  if (status === "failed") {
    return (
      <div className="rounded-2xl border border-border/80 p-3">
        <div className="flex aspect-[2/3] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface px-3 text-center">
          <BookImage className="size-5 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
            The cover didn&apos;t come through. You can draw one in the studio.
          </p>
        </div>
      </div>
    );
  }

  /* Nothing is being drawn from this page (a paused book, or a cover still
     being drawn by an earlier visit): a quiet frame, not a pulse that
     promises a picture. */
  if (status === "idle" || status === "elsewhere") {
    return (
      <div className="rounded-2xl border border-border/80 p-3">
        <div className="flex aspect-[2/3] flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface px-3 text-center">
          <BookImage className="size-5 text-muted-foreground/60" aria-hidden="true" />
          <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
            {status === "elsewhere"
              ? "Your cover is still being drawn. It will be waiting in the studio."
              : "Your cover appears here."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border/80 p-3" role="status" aria-live="polite">
      <div className="flex aspect-[2/3] animate-pulse flex-col items-center justify-center rounded-lg bg-primary-soft px-3 text-center">
        <BookImage className="size-5 text-primary-strong" aria-hidden="true" />
        <p className="mt-2 text-[11px] font-semibold text-primary-strong">Drawing your cover…</p>
      </div>
    </div>
  );
}

function ChecklistRow({
  done,
  label,
  children,
}: {
  done?: boolean;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-border/60 py-3 last:border-b-0">
      <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
        {done ? (
          <Check className="size-3.5 text-emerald-700" />
        ) : (
          <span className="size-3.5 rounded-full border border-border" />
        )}
        {label}
      </p>
      <div className="mt-2 pl-5 text-sm">{children}</div>
    </div>
  );
}
