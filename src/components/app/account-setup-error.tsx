"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SignOutButton } from "@clerk/nextjs";
import { site } from "@/lib/site";

/** Waits before each automatic retry of a passing problem (database waking up, Clerk slow). */
const RETRY_DELAYS_MS = [3_000, 8_000, 20_000];
/** A failure this long after the last one starts a fresh series of retries. */
const SERIES_RESET_MS = 10 * 60 * 1000;
const STORAGE_KEY = "studio-setup-retries";

function readRetries(): number {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const saved = JSON.parse(raw) as { count?: unknown; at?: unknown };
    if (typeof saved.count !== "number" || typeof saved.at !== "number") return 0;
    if (Date.now() - saved.at > SERIES_RESET_MS) return 0;
    return saved.count;
  } catch {
    return 0;
  }
}

/* sessionStorage has no change event within the same tab: it is read once
   for the starting count, then the component keeps its own. */
const subscribeToNothing = () => () => {};

function writeRetries(count: number) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ count, at: Date.now() }));
  } catch {
    // Storage blocked (private window): the retries simply do not survive a reload.
  }
}

/**
 * Shown instead of the studio when a signed-in person has no profile on
 * this request. A passing problem on our side ("unavailable") retries on
 * its own a few times before asking anything of the person; every case
 * keeps a Try again button, so the screen is never a dead end. The
 * founder is alerted from the server either way.
 */
export function AccountSetupError({ temporary }: { temporary: boolean }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // null on the server and during hydration: sessionStorage is browser-only.
  const stored = useSyncExternalStore(subscribeToNothing, readRetries, () => null);
  /* Attempts made on this page. Once set it is the source of truth, so the
     series always ends on the buttons even where sessionStorage is blocked
     (private windows); storage only carries the count across reloads. */
  const [attempts, setAttempts] = useState<number | null>(null);
  const retries = stored === null ? null : (attempts ?? stored);

  const retrying = temporary && retries !== null && retries < RETRY_DELAYS_MS.length;

  useEffect(() => {
    // The next wait starts once the previous refresh has come back.
    if (!retrying || refreshing || retries === null) return;
    const timer = window.setTimeout(() => {
      const next = retries + 1;
      writeRetries(next);
      setAttempts(next);
      // Re-runs the app layout on the server, profile setup included.
      startRefresh(() => router.refresh());
    }, RETRY_DELAYS_MS[retries]);
    return () => window.clearTimeout(timer);
  }, [retrying, refreshing, retries, router]);

  function tryAgain() {
    writeRetries(0);
    setAttempts(0);
    startRefresh(() => router.refresh());
  }

  // A refresh still on its way counts as waiting: the failure screen only
  // appears once the last attempt has really come back.
  const waiting = retrying || retries === null || refreshing;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface-warm p-6">
      <div className="w-full max-w-md rounded-2xl border-2 border-foreground bg-background p-8 text-center shadow-md">
        {temporary && waiting ? (
          <>
            <h1 className="font-display text-2xl font-extrabold">Opening your studio…</h1>
            <p className="mt-3 text-muted-foreground" role="status">
              This is taking a little longer than usual. We&apos;re trying again for you.
            </p>
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl font-extrabold">We couldn&apos;t open your studio</h1>
            <p className="mt-3 text-muted-foreground">
              {temporary
                ? "Something on our side isn't answering right now. Your account, books and credits are safe. We've been alerted; please try again in a minute."
                : "You're signed in, but your account didn't finish setting up. We've been alerted and will fix it quickly."}{" "}
              You can also email us at{" "}
              <a
                href={`mailto:${site.contactEmail}`}
                className="font-semibold text-foreground underline underline-offset-4"
              >
                {site.contactEmail}
              </a>
              .
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={tryAgain}
                disabled={refreshing}
                className="inline-flex cursor-pointer items-center rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-on-primary ring-2 ring-foreground transition-colors hover:bg-primary-strong disabled:cursor-wait disabled:opacity-60"
              >
                {refreshing ? "Trying…" : "Try again"}
              </button>
              <SignOutButton>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background transition-colors hover:bg-foreground/85"
                >
                  Log out
                </button>
              </SignOutButton>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
