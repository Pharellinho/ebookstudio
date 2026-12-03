import type { Metadata } from "next";
import { breadcrumbJsonLd, formatSeoTitle, jsonLd, pageMetadata } from "@/lib/seo";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { CHAPTER_REWRITE_CREDITS, creditsForRegeneration } from "@/lib/billing/plans";
import { MAX_COLORING_PAGES } from "@/lib/coloring";
import { formats } from "@/lib/content";
import { formatGuide, generatorFacts } from "@/lib/format-guides";
import { posts } from "@/lib/posts";
import { IdeaForm } from "@/components/idea-form";
import { Cta } from "@/components/sections/cta";
import { Faq, faqStructuredData } from "@/components/sections/faq";

/** "a coloring book", "an interactive workbook". */
function withArticle(name: string): string {
  const lower = name.toLowerCase();
  return `${/^[aeiou]/.test(lower) ? "an" : "a"} ${lower}`;
}

export function generateStaticParams() {
  return formats.map((format) => ({ slug: format.slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/ebook-types/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const format = formats.find((item) => item.slug === slug);
  if (!format) return {};

  /* A coloring book is drawn, not written: its pack holds print-ready PDFs
     and one PNG per page, never an EPUB or a DOCX. Coloring books are Pro
     only, so the "first ebook free" line is kept for the written formats. */
  const description =
    format.slug === "coloring-book"
      ? `${format.summary} Up to ${MAX_COLORING_PAGES} pages for ${format.credits} credits on Pro, as print-ready PDFs for Amazon KDP.`
      : `${format.summary} ${format.pages} pages, ${format.credits} credits on Pro. Write your first ebook free.`;

  return pageMetadata({
    title: formatSeoTitle(format.slug, format.name),
    description,
    path: `/ebook-types/${format.slug}`,
  });
}

export default async function EbookTypePage({
  params,
}: PageProps<"/ebook-types/[slug]">) {
  const { slug } = await params;
  const format = formats.find((item) => item.slug === slug);
  const guide = format ? formatGuide(format.slug) : null;
  if (!format || !guide) notFound();

  const others = formats.filter((item) => item.slug !== format.slug);
  const isColoring = format.slug === "coloring-book";
  // Null for a format the regenerate route refuses (coloring books).
  const regenCredits = creditsForRegeneration(format.slug);
  const facts = isColoring ? null : generatorFacts(format);
  const article = guide.article
    ? posts.find((post) => post.slug === guide.article) ?? null
    : null;
  const related = guide.related
    .map((item) => ({ ...item, format: formats.find((f) => f.slug === item.slug) }))
    .filter((item) => item.format);

  // The FAQ below and its FAQPage schema come from the same array.
  const structuredData = [
    faqStructuredData(guide.faqs),
    breadcrumbJsonLd([
      { name: "Home", path: "/" },
      { name: "Ebook types", path: "/ebook-types" },
      { name: format.name, path: `/ebook-types/${format.slug}` },
    ]),
  ];

  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }}
      />
      <section className="border-b border-border bg-surface py-16 lg:py-20">
        <div className="container-page grid gap-12 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
              <Link href="/ebook-types" className="font-semibold text-primary underline-offset-4 hover:underline">
                Ebook types
              </Link>
              <span aria-hidden="true"> / </span>
              <span>{format.name}</span>
            </nav>
            <h1 className="mt-3 font-display text-4xl font-bold sm:text-5xl">
              {guide.h1}
            </h1>
            <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
              {format.summary}
            </p>
            <p className="mt-3 text-muted-foreground">
              Built for: {format.audience}
            </p>

            <div className="mt-8">
              {/* The idea box leads to Scribe, which writes ebooks only: a
                  coloring idea typed there came back as a prose guide. A
                  coloring book starts in its own studio, after sign-up. */}
              {isColoring ? (
                <div className="rounded-2xl border border-border bg-background p-6 shadow-sm">
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Coloring books have their own studio: give it a theme,
                    approve the plan of its pages, and every page is drawn as
                    clean black lines, ready to print. The studio is part of
                    Pro.
                  </p>
                  <Link
                    href="/signup?redirect_url=%2Fcoloring"
                    className="mt-5 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary transition-colors duration-200 hover:bg-primary-strong"
                  >
                    Open the coloring studio
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                </div>
              ) : (
                <IdeaForm />
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-background p-6 shadow-md">
            <h2 className="font-display text-lg font-semibold">
              What this format produces
            </h2>
            <ul className="mt-5 space-y-3">
              {format.highlights.map((highlight) => (
                <li key={highlight} className="flex items-start gap-3">
                  <Check
                    className="mt-0.5 size-5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="text-sm text-muted-foreground">
                    {highlight}
                  </span>
                </li>
              ))}
            </ul>

            <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-5 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">Pages</dt>
                <dd className="mt-1 font-display font-semibold">
                  {format.pages}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {isColoring ? "Scenes" : "Chapters"}
                </dt>
                <dd className="mt-1 font-display font-semibold">
                  {format.chapters}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Credits</dt>
                <dd className="mt-1 font-display font-semibold text-primary">
                  {format.credits}
                </dd>
              </div>
            </dl>

            {/* What the files and the paid extras really are for this format:
                coloring packs hold PDFs and PNGs only, and only ebooks can be
                regenerated (creditsForRegeneration). */}
            <div className="mt-5 space-y-2 border-t border-border pt-5 text-sm leading-relaxed text-muted-foreground">
              <p>
                <span className="font-semibold text-foreground">Files: </span>
                {isColoring
                  ? "a printable PDF, a PNG of every page and, once the book reaches KDP's 24-page minimum, the Amazon KDP interior and cover PDFs, with Pro."
                  : "a typeset PDF for print and Amazon KDP, an EPUB for Kindle and Apple Books, and a DOCX, with Pro."}
              </p>
              {regenCredits !== null ? (
                <p>
                  <span className="font-semibold text-foreground">Regeneration (Pro): </span>
                  one chapter for {CHAPTER_REWRITE_CREDITS} credits, the whole
                  book for {regenCredits}. Title, subtitle, outline and cover stay.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="container-page mx-auto max-w-3xl space-y-5 text-lg leading-relaxed text-muted-foreground">
          {guide.intro.map((paragraph) => (
            <p key={paragraph.slice(0, 40)}>{paragraph}</p>
          ))}
        </div>
      </section>

      <section className="border-y border-border bg-surface py-16 lg:py-20">
        <div className="container-page">
          <h2 className="font-display text-2xl font-bold sm:text-3xl">
            Who {withArticle(format.name)} is for
          </h2>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {guide.whoFor.map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-border bg-background p-6"
              >
                <h3 className="font-display text-lg font-semibold">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {item.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="container-page mx-auto max-w-3xl">
          <h2 className="font-display text-2xl font-bold sm:text-3xl">
            What you get
          </h2>
          <div className="mt-6 space-y-5 leading-relaxed text-muted-foreground">
            {guide.structure.map((paragraph) => (
              <p key={paragraph.slice(0, 40)}>{paragraph}</p>
            ))}
          </div>
          {facts ? (
            <dl className="mt-8 grid grid-cols-2 gap-4 rounded-2xl border border-border bg-surface-warm p-6 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Chapters planned</dt>
                <dd className="mt-1 font-display font-semibold">About {facts.chapters}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Words per chapter</dt>
                <dd className="mt-1 font-display font-semibold">
                  About {facts.wordsPerChapter.toLocaleString("en-US")}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Whole book</dt>
                <dd className="mt-1 font-display font-semibold">
                  About {facts.totalWords.toLocaleString("en-US")} words
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Typeset length</dt>
                <dd className="mt-1 font-display font-semibold">{format.pages} pages</dd>
              </div>
            </dl>
          ) : null}
          <p className="mt-6 text-sm text-muted-foreground">
            Want to see how a word count turns into pages at other sizes? Try the{" "}
            <Link
              href="/tools/word-count-to-pages"
              className="font-semibold text-primary underline-offset-4 hover:underline"
            >
              word count to pages converter
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="border-y border-border bg-surface py-16 lg:py-20">
        <div className="container-page">
          <h2 className="font-display text-2xl font-bold sm:text-3xl">
            How people earn with {withArticle(format.name)}
          </h2>
          <p className="mt-3 max-w-2xl text-muted-foreground">
            The book is the asset: write it once, then put it where it can keep
            working. Results depend on your topic, your audience and how you
            promote it.
          </p>
          <div className="mt-8 grid gap-5 md:grid-cols-2">
            {guide.earn.map((item) => (
              <div
                key={item.channel}
                className="rounded-2xl border border-border bg-background p-6"
              >
                <h3 className="font-display text-lg font-semibold">
                  {item.channel}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {item.body}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-6 text-sm text-muted-foreground">
            Selling on Amazon? Work out your royalty per sale with the free{" "}
            <Link
              href="/tools/kdp-royalty-calculator"
              className="font-semibold text-primary underline-offset-4 hover:underline"
            >
              KDP royalty calculator
            </Link>
            .
          </p>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="container-page mx-auto grid max-w-5xl gap-12 lg:grid-cols-2">
          <div>
            <h2 className="font-display text-2xl font-bold sm:text-3xl">
              How it works in EbookStudio
            </h2>
            <div className="mt-6 space-y-5 leading-relaxed text-muted-foreground">
              {guide.workflow.map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </div>
          </div>
          <div>
            <h2 className="font-display text-2xl font-bold sm:text-3xl">
              Before you publish
            </h2>
            <div className="mt-6 space-y-5 leading-relaxed text-muted-foreground">
              {guide.finishing.map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </div>
            <div className="mt-8 rounded-2xl border border-border bg-surface-warm p-6">
              <p className="font-display text-lg font-semibold">
                {format.credits} credits on Pro
              </p>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {isColoring
                  ? "Coloring books are part of Pro, sold in monthly credit tiers. Move up a tier anytime, cancel anytime."
                  : "Your first ebook is free to write and read in the studio. Pro unlocks the files and further books, in monthly credit tiers. Move up a tier anytime, cancel anytime."}
              </p>
              <Link
                href="/pricing"
                className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline"
              >
                See pricing and credit tiers
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="border-t border-border bg-surface py-16 lg:py-20">
        <div className="container-page grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="font-display text-2xl font-bold sm:text-3xl">
              Pairs well with
            </h2>
            <ul className="mt-6 space-y-4">
              {related.map((item) => (
                <li key={item.slug}>
                  <Link
                    href={`/ebook-types/${item.slug}`}
                    className="font-display font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {item.format?.name}
                  </Link>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    {item.why}
                  </p>
                </li>
              ))}
            </ul>
          </div>
          {article ? (
            <div>
              <h2 className="font-display text-2xl font-bold sm:text-3xl">
                Further reading
              </h2>
              <Link
                href={`/blog/${article.slug}`}
                className="mt-6 block rounded-2xl border border-border bg-background p-6 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
              >
                <p className="font-display text-lg font-semibold">
                  {article.title}
                </p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {article.description}
                </p>
              </Link>
            </div>
          ) : null}
        </div>
      </section>

      <Faq
        items={guide.faqs}
        title={`${format.name} questions`}
      />

      <section className="py-16 lg:py-20">
        <div className="container-page">
          <h2 className="font-display text-2xl font-bold">
            Other formats to consider
          </h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((other) => (
              <Link
                key={other.slug}
                href={`/ebook-types/${other.slug}`}
                className="rounded-xl border border-border bg-surface p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md"
              >
                <p className="font-display text-sm font-semibold">
                  {other.name}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {other.pages} pages · {other.credits} credits
                </p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <Cta />
    </>
  );
}
