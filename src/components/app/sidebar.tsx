"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  ChevronRight,
  Crown,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Palette,
  PenTool,
  Plus,
  Settings,
  X,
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

const FEEDBACK_HREF = "mailto:hello@ebookstudioai.com?subject=EbookStudio%20feedback";

type SidebarProps = {
  displayName: string | null;
  email: string | null;
  plan: PlanId;
  /** Credits left this cycle (Pro). */
  credits?: number;
  /** Free account: its one free book is spent. */
  freeBookUsed?: boolean;
};

/**
 * Desktop (lg and up): a fixed column on the left.
 * Phones and tablets: a slim top bar (menu button, logo, avatar); the menu
 * button opens the same content as a drawer from the left, in a native
 * modal <dialog> (focus stays inside, Escape and the backdrop close it).
 */
export function AppSidebar(props: SidebarProps) {
  const { credits = 0 } = props;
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
    <>
      <MobileBar {...props} shownCredits={shownCredits} />
      <aside className="hidden h-full w-[272px] shrink-0 flex-col border-r border-border/80 bg-background lg:flex">
        <div className="px-5 py-5">
          <Logo />
        </div>
        <SidebarBody {...props} shownCredits={shownCredits} variant="desktop" />
      </aside>
    </>
  );
}

function MobileBar(props: SidebarProps & { shownCredits: number }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  /* Closes the drawer and any dialog opened from inside it (Upgrade): a
     modal left open inside a closed drawer would be invisible yet still
     block the whole page. */
  const close = () => {
    const node = drawer.current;
    if (!node) return;
    node.querySelectorAll("dialog[open]").forEach((inner) => (inner as HTMLDialogElement).close());
    node.close();
  };

  /* A new page closes the drawer. */
  useEffect(() => {
    close();
  }, [pathname]);

  /* While it is open: the page behind does not scroll, and growing the
     window to the desktop layout (where the column shows) closes it. */
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => {
      if (wide.matches) close();
    };
    wide.addEventListener("change", onWide);
    return () => {
      root.style.overflow = previous;
      wide.removeEventListener("change", onWide);
    };
  }, [open]);

  const onDrawerClick = (event: MouseEvent<HTMLDialogElement>) => {
    // A click on the backdrop (the dialog element itself) closes it.
    if (event.target === event.currentTarget) {
      close();
      return;
    }
    /* Following a link closes it too (even to the page already shown),
       except a link that opens a dialog on top (Upgrade): closing the
       drawer would hide that dialog with it. */
    const link = (event.target as HTMLElement).closest("a[href]");
    if (link && !link.matches("[aria-haspopup='dialog']") && event.currentTarget.contains(link)) {
      const inner = link.closest("dialog");
      if (inner === event.currentTarget) close();
    }
  };

  return (
    <header className="flex items-center justify-between gap-3 border-b border-border/80 bg-background px-3 py-2.5 lg:hidden">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="Open menu"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="app-menu"
          onClick={() => {
            if (!drawer.current || drawer.current.open) return;
            drawer.current.showModal();
            setOpen(true);
          }}
          className="flex size-10 cursor-pointer items-center justify-center rounded-xl text-foreground hover:bg-muted"
        >
          <Menu className="size-5" aria-hidden="true" />
        </button>
        <Logo />
      </div>
      <UserButton
        /* Account settings open on Settings, not in Clerk's modal: that
           page explains why "Delete account" waits while Pro renews. */
        userProfileMode="navigation"
        userProfileUrl="/account?tab=account"
        appearance={{ elements: { avatarBox: "size-9 rounded-full" } }}
      />

      <dialog
        id="app-menu"
        ref={drawer}
        aria-label="Menu"
        onClick={onDrawerClick}
        /* Only the drawer's own close: React also bubbles the close of the
           Upgrade dialog nested inside it up to here. */
        onClose={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
        className="fixed inset-y-0 right-auto left-0 m-0 h-dvh max-h-none w-[86vw] max-w-[340px] overflow-y-auto border-0 bg-background p-0 text-foreground shadow-2xl transition-transform duration-200 ease-out backdrop:bg-foreground/45 starting:-translate-x-full"
      >
        <div className="flex min-h-full flex-col">
          <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-4">
            <Logo />
            <button
              type="button"
              onClick={close}
              aria-label="Close menu"
              className="flex size-10 cursor-pointer items-center justify-center rounded-xl text-foreground hover:bg-muted"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
          <SidebarBody {...props} variant="drawer" />
        </div>
      </dialog>
    </header>
  );
}

function SidebarBody({
  displayName,
  email,
  plan,
  freeBookUsed = false,
  shownCredits,
  variant,
}: SidebarProps & { shownCredits: number; variant: "desktop" | "drawer" }) {
  const pathname = usePathname();
  const paid = plan !== "free";
  const drawer = variant === "drawer";

  /* Bigger touch targets in the drawer, the compact column on desktop. */
  const rowClass = drawer
    ? "gap-4 px-4 py-3.5 text-base"
    : "gap-3 px-3 py-2.5 text-sm";
  const iconClass = drawer ? "size-5 shrink-0" : "size-4 shrink-0";

  return (
    <>
      <div className="px-4">
        <div className="overflow-hidden rounded-2xl bg-primary text-on-primary shadow-[0_8px_24px_rgba(212,160,23,0.28)]">
          <div className="relative px-4 pt-4 pb-3">
            <Zap className="absolute top-3.5 right-3.5 size-5 opacity-80" aria-hidden="true" />
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-80">
              {paid ? "Credits" : "Free account"}
            </p>
            {paid ? (
              <Link href="/account?tab=credits" className="mt-1 flex items-baseline gap-1.5 hover:underline">
                <span className="font-display text-3xl font-extrabold tracking-tight tabular-nums">
                  {shownCredits.toLocaleString("en-US")}
                </span>
                <span className="text-sm font-semibold opacity-90">credits left</span>
              </Link>
            ) : (
              <p className="mt-1 flex items-baseline gap-1.5">
                <span className="font-display text-3xl font-extrabold tracking-tight tabular-nums">
                  {freeBookUsed ? 0 : 1}
                </span>
                <span className="text-sm font-semibold opacity-90">
                  {freeBookUsed ? "free books left" : "free book"}
                </span>
              </p>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 bg-black/10 px-4 py-2.5">
            <span className="flex items-center gap-2 text-sm font-bold">
              <span className="flex size-7 items-center justify-center rounded-lg bg-background/25">
                <Crown className="size-4" aria-hidden="true" />
              </span>
              {PLAN_NAMES[plan]} plan
            </span>
            {paid ? (
              <Link
                href="/account?tab=plan"
                className="inline-flex items-center gap-0.5 rounded-lg bg-background/25 px-2.5 py-1.5 text-xs font-bold hover:bg-background/40"
              >
                Manage
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </Link>
            ) : (
              <UpgradeTrigger className="inline-flex items-center gap-0.5 rounded-lg bg-background/25 px-2.5 py-1.5 text-xs font-bold hover:bg-background/40">
                Upgrade
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </UpgradeTrigger>
            )}
          </div>
        </div>
      </div>

      <nav className="mt-4 flex flex-1 flex-col gap-1 px-3 lg:mt-5" aria-label="App">
        {nav.map((item) => {
          const Icon = item.icon;
          const active =
            !item.disabled &&
            (pathname === item.href ||
              (item.href !== "/" && pathname.startsWith(`${item.href}/`)));

          const className = `flex items-center rounded-xl font-semibold transition-colors ${rowClass} ${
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
                <Icon className={iconClass} aria-hidden="true" />
                <span className="flex-1 whitespace-nowrap">{item.label}</span>
                {badge}
              </span>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              className={className}
              aria-current={active ? "page" : undefined}
            >
              <Icon
                className={`${iconClass} ${active ? "text-primary-strong" : ""}`}
                aria-hidden="true"
              />
              <span className="flex-1 whitespace-nowrap">{item.label}</span>
              {badge}
            </Link>
          );
        })}
        <a
          href={FEEDBACK_HREF}
          className={`flex items-center rounded-xl font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${rowClass}`}
        >
          <MessageSquare className={iconClass} aria-hidden="true" />
          Feedback
        </a>
      </nav>

      {/* The studio is the whole app for a signed-in user, so leaving it
          needs a visible way out, not one buried in the avatar menu. */}
      <div className="mt-4 flex items-center gap-3 border-t border-border/80 px-4 py-4">
        {drawer ? (
          /* Clerk's avatar menu opens outside the drawer, where a modal
             dialog makes it unclickable: here the avatar opens Settings. */
          <Link
            href="/account?tab=account"
            aria-label="Account settings"
            className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary font-display text-base font-extrabold text-on-primary"
          >
            {(displayName ?? email ?? "?").trim().charAt(0).toUpperCase() || "?"}
          </Link>
        ) : (
          <UserButton
            userProfileMode="navigation"
            userProfileUrl="/account?tab=account"
            appearance={{ elements: { avatarBox: "size-9 rounded-full" } }}
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{displayName ?? "Account"}</p>
          {email ? <p className="truncate text-xs text-muted-foreground">{email}</p> : null}
        </div>
        <SignOutButton>
          <button
            type="button"
            aria-label="Log out"
            title="Log out"
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LogOut className="size-5" aria-hidden="true" />
          </button>
        </SignOutButton>
      </div>
    </>
  );
}
