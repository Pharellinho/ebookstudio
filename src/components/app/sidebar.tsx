"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Palette,
  PenTool,
  Plus,
  Settings,
  Zap,
} from "lucide-react";
import { SignOutButton, UserButton } from "@clerk/nextjs";
import { Logo } from "@/components/logo";
import { PLAN_NAMES, type PlanId } from "@/lib/billing/plans";
import { UpgradeTrigger } from "@/components/app/upgrade-dialog";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: "NEW" | "SOON";
  disabled?: boolean;
};

const nav: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/create", label: "Create ebook", icon: Plus },
  { href: "/coloring", label: "Coloring books", icon: Palette, badge: "NEW" },
  { href: "/books", label: "My eBooks", icon: BookOpen },
  {
    href: "#",
    label: "Editor",
    icon: PenTool,
    badge: "SOON",
    disabled: true,
  },
  { href: "/account", label: "Settings", icon: Settings },
];

export function AppSidebar({
  displayName,
  email,
  plan,
  credits = 0,
}: {
  displayName: string | null;
  email: string | null;
  plan: PlanId;
  /** Credits left this cycle (Pro). */
  credits?: number;
}) {
  const pathname = usePathname();
  const paid = plan !== "free";
  /* A page that spends credits without a reload (the studio) announces the
     new balance; it shows until the server sends a newer count. */
  const [live, setLive] = useState<{ from: number; value: number } | null>(null);
  useEffect(() => {
    const onCredits = (event: Event) => {
      const value = (event as CustomEvent<number>).detail;
      if (typeof value === "number") setLive({ from: credits, value });
    };
    window.addEventListener("ebookstudio:credits", onCredits);
    return () => window.removeEventListener("ebookstudio:credits", onCredits);
  }, [credits]);
  const shownCredits = live && live.from === credits ? live.value : credits;

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-border/80 bg-background lg:h-full lg:w-[272px] lg:border-r lg:border-b-0">
      <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-5 lg:py-5">
        <Logo />
        {/* Phones: the account controls live in this top bar; the desktop
            sidebar keeps them at its bottom (hidden below lg). */}
        <div className="flex items-center gap-2 lg:hidden">
          {paid ? (
            <Link
              href="/account?tab=credits"
              className="rounded-full bg-primary px-2.5 py-1 text-[11px] font-bold tabular-nums text-on-primary"
            >
              {`${shownCredits.toLocaleString("en-US")} credits`}
            </Link>
          ) : (
            <UpgradeTrigger className="rounded-full bg-primary px-3 py-1 text-[11px] font-bold text-on-primary">
              Upgrade
            </UpgradeTrigger>
          )}
          <SignOutButton>
            <button
              type="button"
              aria-label="Log out"
              className="flex size-9 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <LogOut className="size-4" aria-hidden="true" />
            </button>
          </SignOutButton>
          <UserButton
            userProfileMode="navigation"
            userProfileUrl="/account?tab=account"
            appearance={{ elements: { avatarBox: "size-8 rounded-full" } }}
          />
        </div>
      </div>

      <div className="hidden px-4 lg:block">
        <div className="relative overflow-hidden rounded-2xl bg-primary p-4 text-on-primary shadow-[0_8px_24px_rgba(212,160,23,0.28)]">
          <Zap
            className="absolute top-3 right-3 size-5 opacity-80"
            aria-hidden="true"
          />
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-80">
            Your plan
          </p>
          <p className="mt-1 font-display text-2xl font-extrabold tracking-tight">
            {PLAN_NAMES[plan]}
          </p>
          <div className="mt-4 flex items-center justify-between gap-2">
            {paid ? (
              <Link
                href="/account?tab=credits"
                className="inline-flex items-center gap-1 rounded-full bg-black/10 px-2.5 py-1 text-[10px] font-bold uppercase tabular-nums hover:bg-black/15"
              >
                {`${shownCredits.toLocaleString("en-US")} credits`}
              </Link>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-black/10 px-2.5 py-1 text-[10px] font-bold uppercase tabular-nums">
                Free plan
              </span>
            )}
            {paid ? (
              <Link
                href="/account?tab=plan"
                className="text-[11px] font-bold underline-offset-2 hover:underline"
              >
                Manage →
              </Link>
            ) : (
              <UpgradeTrigger
                className="text-[11px] font-bold underline-offset-2 hover:underline"
              >
                Upgrade →
              </UpgradeTrigger>
            )}
          </div>
        </div>
      </div>

      <nav
        className="flex flex-1 flex-row gap-1 overflow-x-auto px-3 pb-3 lg:mt-5 lg:flex-col lg:overflow-visible lg:px-3 lg:pb-0"
        aria-label="App"
      >
        {nav.map((item) => {
          const Icon = item.icon;
          const active =
            !item.disabled &&
            (pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(`${item.href}/`)));

          const className = `flex min-w-fit items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-colors ${
            active
              ? "bg-primary/20 text-primary-strong"
              : item.disabled
                ? "cursor-not-allowed text-muted-foreground/50"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
          }`;

          const badge =
            item.badge === "NEW" ? (
              <span className="rounded-md bg-destructive px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide text-white">
                NEW
              </span>
            ) : item.badge === "SOON" ? (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[9px] font-bold uppercase text-muted-foreground">
                Soon
              </span>
            ) : null;

          if (item.disabled) {
            return (
              <span key={item.label} className={className} aria-disabled>
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span className="flex-1 whitespace-nowrap">{item.label}</span>
                {badge}
              </span>
            );
          }

          return (
            <Link key={item.href} href={item.href} className={className}>
              <Icon
                className={`size-4 shrink-0 ${active ? "text-primary-strong" : ""}`}
                aria-hidden="true"
              />
              <span className="flex-1 whitespace-nowrap">{item.label}</span>
              {badge}
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto hidden space-y-1 border-t border-border/80 p-3 lg:block">
        <a
          href={`mailto:hello@ebookstudioai.com?subject=EbookStudio%20feedback`}
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <MessageSquare className="size-4" aria-hidden="true" />
          Feedback
        </a>
        {/* The studio is the whole app for a signed-in user, so leaving it
            needs a visible way out, not one buried in the avatar menu. */}
        <SignOutButton>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LogOut className="size-4" aria-hidden="true" />
            Log out
          </button>
        </SignOutButton>
        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <UserButton
            /* Account settings open on Settings, not in Clerk's modal: that
               page explains why "Delete account" waits while Pro renews. */
            userProfileMode="navigation"
            userProfileUrl="/account?tab=account"
            appearance={{
              elements: {
                avatarBox: "size-9 rounded-full",
              },
            }}
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">
              {displayName ?? "Account"}
            </p>
            {email ? (
              <p className="truncate text-xs text-muted-foreground">{email}</p>
            ) : null}
          </div>
        </div>
      </div>
    </aside>
  );
}
