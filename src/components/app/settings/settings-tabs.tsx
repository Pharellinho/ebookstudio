"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { Notice } from "@/components/app/settings/notice";
import { FOCUS } from "@/components/app/settings/ui";

export type TabId = "plan" | "credits" | "account";

const TABS: { id: TabId; label: string }[] = [
  { id: "plan", label: "Plan & billing" },
  { id: "credits", label: "Credits" },
  { id: "account", label: "Account" },
];

/** A success message raised by an action inside a tab (upgrade, resume). */
export type Flash = { title: string; body?: string };

type SettingsContext = {
  select: (tab: TabId, hash?: string) => void;
  flash: Flash | null;
  setFlash: (flash: Flash | null) => void;
};

function isTabId(value: string | null): value is TabId {
  return TABS.some((item) => item.id === value);
}

const Context = createContext<SettingsContext | null>(null);

export function useSettings(): SettingsContext {
  const value = useContext(Context);
  if (!value) throw new Error("useSettings outside SettingsTabs");
  return value;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Scrolls to an element by id and focuses its heading (or itself). */
export function revealTarget(id: string): boolean {
  const target = document.getElementById(id);
  if (!target) return false;
  target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  const heading = target.matches("h2") ? target : target.querySelector<HTMLElement>("h2[tabindex]");
  heading?.focus({ preventScroll: true });
  return true;
}

/**
 * The three Settings tabs. Every panel is rendered once on the server and
 * stays mounted; switching only hides and shows, so Stripe is never asked
 * again for a click. The URL follows with ?tab= (history only, no request).
 */
export function SettingsTabs({
  initialTab,
  badge,
  panels,
}: {
  initialTab: TabId;
  /** Credits left, shown next to "Credits" on Pro. */
  badge: number | null;
  panels: Record<TabId, ReactNode>;
}) {
  const [tab, setTab] = useState<TabId>(initialTab);
  /* A link to /account?tab=… while already here keeps this component (the
     router's state key leaves search params out), so the new initialTab
     never arrives. Follow ?tab= itself: when it changes, the tab follows.
     select() below writes the same value through history, so it agrees. */
  const param = useSearchParams().get("tab");
  const urlTab = isTabId(param) ? param : null;
  const [seenUrlTab, setSeenUrlTab] = useState<TabId | null>(urlTab);
  if (urlTab !== seenUrlTab) {
    setSeenUrlTab(urlTab);
    if (urlTab && urlTab !== tab) setTab(urlTab);
  }
  const [pendingHash, setPendingHash] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  const select = useCallback((next: TabId, hash?: string) => {
    setTab(next);
    setPendingHash(hash ?? null);
    try {
      // null, not history.state: Next then copies its own state in and
      // updates useSearchParams, so a later link to ?tab=… is seen as a change.
      window.history.replaceState(null, "", `/account?tab=${next}`);
    } catch {
      /* History can refuse in odd embeds; the tab still switches. */
    }
  }, []);

  /* After a switch, reveal the asked section once its panel is visible. */
  useEffect(() => {
    if (!pendingHash) return;
    const frame = requestAnimationFrame(() => {
      revealTarget(pendingHash);
      setPendingHash(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, pendingHash]);

  /* A #hash in the address on arrival (/account#plan-heading). */
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash || hash.startsWith("/")) return;
    const target = document.getElementById(hash);
    if (target && document.getElementById(`panel-${initialTab}`)?.contains(target)) {
      requestAnimationFrame(() => revealTarget(hash));
    }
  }, [initialTab]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = TABS.findIndex((item) => item.id === tab);
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    if (next === null) return;
    event.preventDefault();
    const id = TABS[next].id;
    select(id);
    tabRefs.current[id]?.focus();
  }

  const context = useMemo(() => ({ select, flash, setFlash }), [select, flash]);

  return (
    <Context.Provider value={context}>
      <div
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={onKeyDown}
        className="mb-8 flex gap-6 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {TABS.map((item) => {
          const selected = item.id === tab;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabRefs.current[item.id] = node;
              }}
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-controls={`panel-${item.id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(item.id)}
              className={`relative -mb-px min-h-11 shrink-0 cursor-pointer whitespace-nowrap border-b-2 py-3 text-sm font-semibold transition-colors ${FOCUS} ${
                selected
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
              {item.id === "credits" && badge !== null ? (
                <span className="ml-1.5 rounded-full bg-muted px-1.5 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">
                  {badge.toLocaleString("en-US")}
                  <span className="sr-only"> left</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {TABS.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`panel-${item.id}`}
          aria-labelledby={`tab-${item.id}`}
          tabIndex={0}
          hidden={tab !== item.id}
          className="space-y-6 focus-visible:outline-none"
        >
          {item.id === "plan" && flash ? (
            <Notice tone="success" icon={CheckCircle2} title={flash.title} onDismiss={() => setFlash(null)}>
              {flash.body}
            </Notice>
          ) : null}
          {panels[item.id]}
        </div>
      ))}
    </Context.Provider>
  );
}

/**
 * A link to another tab (and a section in it). A real link without
 * JavaScript; with it, it switches the tab in place and focuses the section.
 */
export function TabLink({
  to,
  hash,
  className,
  children,
}: {
  to: TabId;
  hash?: string;
  className?: string;
  children: ReactNode;
}) {
  const { select } = useSettings();
  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    select(to, hash);
  }
  return (
    <a href={`/account?tab=${to}${hash ? `#${hash}` : ""}`} onClick={onClick} className={className}>
      {children}
    </a>
  );
}
