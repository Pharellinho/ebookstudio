"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock, Loader2 } from "lucide-react";
import { Notice } from "@/components/app/settings/notice";
import { RefreshButton } from "@/components/app/settings/refresh-button";
import { btnPrimary, btnSecondary } from "@/components/app/settings/ui";

const RETRY_MS = 3000;
const MAX_TRIES = 10;

/**
 * Back from Stripe Checkout. "active": Pro is on, say so once and clean the
 * address. "activating": paid but not applied yet; the page renders again
 * every few seconds (each render retries the sync) until Pro shows up.
 */
export function CheckoutBanner({
  state,
  credits,
  primaryAction = true,
}: {
  state: "active" | "activating";
  credits: number | null;
  /** False when the plan card already holds the page's one honey button (Resume, Update card). */
  primaryAction?: boolean;
}) {
  const router = useRouter();
  const [dismissed, setDismissed] = useState(false);
  const [tries, setTries] = useState(0);
  const cleaned = useRef(false);

  useEffect(() => {
    if (state !== "active" || cleaned.current) return;
    cleaned.current = true;
    try {
      window.history.replaceState(window.history.state, "", "/account?tab=plan");
    } catch {
      /* The banner still shows; only the address keeps its query. */
    }
  }, [state]);

  useEffect(() => {
    if (state !== "activating" || tries >= MAX_TRIES) return;
    const timer = window.setTimeout(() => {
      setTries((count) => count + 1);
      router.refresh();
    }, RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [state, tries, router]);

  if (state === "active") {
    if (dismissed) return null;
    return (
      <Notice
        tone="success"
        icon={CheckCircle2}
        title="You're on Pro!"
        action={
          <Link href="/create" className={primaryAction ? btnPrimary : btnSecondary}>
            Start a book
          </Link>
        }
        onDismiss={() => setDismissed(true)}
      >
        {credits
          ? `Your ${credits.toLocaleString("en-US")} credits are ready to use.`
          : "Your credits are ready to use."}
      </Notice>
    );
  }

  if (tries >= MAX_TRIES) {
    return (
      <Notice
        tone="info"
        icon={Clock}
        title="Pro is taking longer than usual"
        action={<RefreshButton label="Reload" />}
      >
        Your payment went through. Reload this page in a minute. If Pro still isn&apos;t on, send us a note from
        Feedback and we&apos;ll sort it out. You won&apos;t be charged twice.
      </Notice>
    );
  }

  return (
    <Notice
      tone="info"
      icon={Loader2}
      iconClassName="animate-spin motion-reduce:animate-none"
      title="Payment received. Turning on Pro…"
    >
      This usually takes a few seconds. The page updates by itself.
    </Notice>
  );
}
