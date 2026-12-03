import type { Metadata } from "next";
import { ArrowRight } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { ButtonLink } from "@/components/ui/button";
import { NOINDEX } from "@/lib/seo";

/*
 * Branded 404 for any URL that matches no page, and for notFound() calls
 * that no closer not-found.tsx catches. It renders inside the root layout
 * only (not the marketing one), so it brings the public header and footer
 * itself. Next.js already sends a noindex for 404 responses; the explicit
 * robots tag covers the streamed case too.
 */
export const metadata: Metadata = {
  title: "Page not found",
  robots: NOINDEX,
};

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="main" className="flex flex-1 items-center bg-surface-warm py-24 lg:py-32">
        <div className="container-page mx-auto max-w-xl text-center">
          <p className="eyebrow-pill">Error 404</p>
          <h1 className="mt-5 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">
            This page is not in the catalogue
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-muted-foreground">
            The link may be old, or the address mistyped. Everything else is
            where you left it.
          </p>
          <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <ButtonLink href="/" size="lg">
              Back to the home page
              <ArrowRight className="size-4 text-primary" aria-hidden="true" />
            </ButtonLink>
            <ButtonLink href="/pricing" variant="secondary" size="lg">
              See pricing
            </ButtonLink>
            <ButtonLink href="/ebook-types" variant="secondary" size="lg">
              Ebook types
            </ButtonLink>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
