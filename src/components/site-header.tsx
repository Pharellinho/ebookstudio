import Link from "next/link";
import { ArrowRight, Menu, X } from "lucide-react";
import { Logo } from "@/components/logo";

const links = [
  { label: "How it works", href: "/#how-it-works" },
  { label: "Features", href: "/#features" },
  { label: "Pricing", href: "/pricing" },
  { label: "FAQ", href: "/#faq" },
];

/* Signed in or not is decided in the browser, not on the server: Clerk's
   server <Show> reads the request, which made every marketing page render
   on demand instead of being served as static HTML. The page is built once
   in its signed-out form, and the `data-auth` attribute on <html> (set
   before first paint by the root layout's script, then kept right by
   AuthStateSync) swaps the two variants with CSS. */

/** Hidden once the reader is known to be signed in. */
export const SIGNED_OUT_ONLY = "[[data-auth=in]_&]:hidden";

/* The landing's sections (/#…) are for visitors: a signed-in user asking
   for "/" is sent to the studio, so those links would land them there
   instead. They only show to signed-out readers. */
export function landingOnly(href: string): string {
  return href.startsWith("/#") ? SIGNED_OUT_ONLY : "";
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/70 bg-background/90 backdrop-blur-md">
      <div className="container-page flex h-16 items-center justify-between gap-6">
        <Logo />

        <nav aria-label="Main" className="hidden items-center gap-7 md:flex">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`text-sm font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground ${landingOnly(link.href)}`}
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2 sm:gap-3">
          {/* A plain link, not SignInButton: the button hands Clerk the
              current page as redirect_url, which sent people back to the
              landing after logging in instead of into the studio. */}
          <Link
            href="/login"
            className="hidden cursor-pointer text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground sm:inline [[data-auth=in]_&]:hidden"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background transition-colors duration-200 hover:bg-foreground/85 [[data-auth=in]_&]:hidden"
          >
            Start writing
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>

          {/* No avatar out here: the account menu and sign-out live in the
              studio sidebar. A signed-in reader of a public page gets one
              way back in. */}
          <Link
            href="/dashboard"
            className="hidden shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-sm font-semibold text-background transition-colors duration-200 hover:bg-foreground/85 [[data-auth=in]_&]:inline-flex"
          >
            Open studio
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>

          <details className="group relative md:hidden">
            <summary
              className="flex size-9 cursor-pointer list-none items-center justify-center rounded-lg transition-colors duration-200 hover:bg-muted [&::-webkit-details-marker]:hidden"
              aria-label="Open menu"
            >
              <Menu className="size-5 group-open:hidden" aria-hidden="true" />
              <X className="hidden size-5 group-open:block" aria-hidden="true" />
            </summary>
            <nav
              aria-label="Mobile"
              className="absolute right-0 top-11 w-56 rounded-2xl border border-border bg-background p-2 shadow-lg"
            >
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`block rounded-lg px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground ${landingOnly(link.href)}`}
                >
                  {link.label}
                </Link>
              ))}
              <Link
                href="/login"
                className="block rounded-lg px-3 py-2.5 text-sm font-semibold text-foreground [[data-auth=in]_&]:hidden"
              >
                Log in
              </Link>
              <Link
                href="/dashboard"
                className="hidden rounded-lg px-3 py-2.5 text-sm font-semibold text-foreground [[data-auth=in]_&]:block"
              >
                Open studio
              </Link>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
