import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { Formats } from "@/components/sections/formats";
import { Cta } from "@/components/sections/cta";

export const metadata: Metadata = pageMetadata({
  title: "Ebook Types: 7 AI Ebook Formats and Costs",
  description:
    "Lead magnets, reports, how-to guides, workbooks, course companions, novels and coloring books: the length, chapters and credit cost of each format.",
  path: "/ebook-types",
});

export default function EbookTypesPage() {
  return (
    <>
      <section className="border-b border-border bg-surface py-16 lg:py-20">
        <div className="container-page mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wide text-primary">
            Ebook types
          </p>
          <h1 className="mt-3 font-display text-4xl font-bold sm:text-5xl">
            Seven AI ebook formats, one studio
          </h1>
          <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
            The format changes more than the page count. It changes the outline
            logic, the chapter structure and the way the book is typeset.
          </p>
        </div>
      </section>

      <Formats />
      <Cta />
    </>
  );
}
