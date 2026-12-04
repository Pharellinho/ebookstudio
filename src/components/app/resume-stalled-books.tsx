"use client";

import { useEffect } from "react";

/* At most this many books are picked up per page view. */
const MAX_BOOKS = 3;
/* A book asked for from this browser tab is not asked for again before this
   long: going back and forth between the dashboard and My eBooks, or
   reloading, must not repeat a request (one refused for the hourly limit
   would otherwise be sent again on every view). */
const RESUME_AGAIN_AFTER_MS = 2 * 60_000;

function newAttemptId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The rescue for a book whose background writing broke off (the server's
 * hand-over to its next slice was lost, or the platform cut a slice off):
 * opening the dashboard or My eBooks starts its next slice. The server
 * writes it on its own and goes on from there; the stream is not read.
 * Each book was paid for when it was created, so this never spends credits.
 * A refusal (someone else just picked it up, the author stopped it, or the
 * hourly limit) is harmless: the book is simply looked at again on a later
 * visit.
 * Renders nothing.
 */
export function ResumeStalledBooks({ bookIds }: { bookIds: string[] }) {
  const key = bookIds.join(",");
  useEffect(() => {
    if (!key) return;
    /* Deferred, and the timer cleared on cleanup, so a development double
       mount never sends the same request twice. */
    const timer = window.setTimeout(() => {
      for (const id of key.split(",").slice(0, MAX_BOOKS)) {
        try {
          const last = Number(window.sessionStorage.getItem(`scribe-resume:${id}`));
          if (Number.isFinite(last) && Date.now() - last < RESUME_AGAIN_AFTER_MS) continue;
          window.sessionStorage.setItem(`scribe-resume:${id}`, String(Date.now()));
        } catch {
          // Storage blocked (private mode): ask anyway; the server refuses a second claim.
        }
        /* auto: nobody clicked. This list can be an old copy (the browser's
           Back button restores it as it was), so the server takes the book
           only if it still should go on, and never after the author's Stop. */
        void fetch(`/api/books/${id}/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attempt: newAttemptId(), auto: true }),
        })
          .then((res) => res.body?.cancel())
          .catch(() => {});
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [key]);
  return null;
}
