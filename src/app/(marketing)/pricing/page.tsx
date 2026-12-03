import type { Metadata } from "next";
import { jsonLd, pageMetadata } from "@/lib/seo";
import { PricingTable } from "@/components/sections/pricing-table";
import { Faq, faqStructuredData } from "@/components/sections/faq";
import { faqs, formats } from "@/lib/content";
import {
  CHAPTER_REWRITE_CREDITS,
  COLORING_BOOK_CREDITS,
  COVER_RUN_CREDITS,
  CREDIT_TIERS,
  REGEN_CREDITS,
  creditsForRegeneration,
} from "@/lib/billing/plans";
import { pricing, site } from "@/lib/site";

const lowestPaid = Math.min(...CREDIT_TIERS.map((tier) => tier.price));
const highestPaid = Math.max(...CREDIT_TIERS.map((tier) => tier.price));

export const metadata: Metadata = pageMetadata({
  title: `Pricing: First Ebook Free, Pro From $${lowestPaid}/mo`,
  description: `Your first ebook is free. Pro is one plan in ${CREDIT_TIERS.length} monthly tiers, from $${lowestPaid} for ${CREDIT_TIERS[0].credits} credits to $${highestPaid}. See what each format costs. Cancel anytime.`,
  path: "/pricing",
});

const productSchema = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: `${site.name} Pro`,
  description:
    "Ebook studio subscription with monthly credits, PDF, EPUB, DOCX and KDP exports, and commercial rights.",
  brand: { "@type": "Brand", name: site.name },
  offers: {
    "@type": "AggregateOffer",
    priceCurrency: "USD",
    lowPrice: lowestPaid,
    highPrice: highestPaid,
    offerCount: CREDIT_TIERS.length,
    url: `${site.url}/pricing`,
  },
};

/* Whole-book regeneration prices, from the formats the regenerate route
   accepts (coloring books are redrawn page by page instead). */
const regenPrices = Object.values(REGEN_CREDITS);
const lowestRegen = Math.min(...regenPrices);
const highestRegen = Math.max(...regenPrices);

/* The questions people ask before paying, answered the way billing really
   works (src/lib/billing and src/app/api/billing). The visible FAQ and its
   FAQPage data come from this one list, so they cannot drift apart. */
const pricingFaqs = [
  ...faqs,
  {
    q: "Can I cancel anytime?",
    a: "Yes, from your account. Pro stays active until the end of the month you have already paid for, with the credits you have left, and you can resume it before that date if you change your mind. There are no refunds for a partial month, except where the law requires one.",
  },
  {
    q: "Do unused credits roll over?",
    a: "No. At every monthly renewal your balance is reset to your tier's credits, whatever was left. Pick the tier that matches what you write in a month; you can move up whenever you need more.",
  },
  {
    q: "What happens when I move up a tier?",
    a: "The change is immediate and prorated: you pay the price difference for the days left in your current month and receive the extra credits for those same days right away. Your renewal date does not move. There is no self-serve move down: to switch to a smaller tier, cancel and subscribe again once your paid month ends.",
  },
  {
    q: "What if a generation fails?",
    a: "If a book cannot be created, or a chapter rewrite, a whole-book regeneration or a cover run fails, the work is rolled back and the credits it cost return to your balance automatically. If a new book stops partway through writing, you can resume it for free.",
  },
  {
    q: "Can I regenerate a book or a chapter?",
    a: `Yes, on Pro. Rewrite a single chapter for ${CHAPTER_REWRITE_CREDITS} credits, with an optional instruction, and switch back to the previous version for free if you prefer it. Or regenerate a whole ebook for ${lowestRegen} to ${highestRegen} credits depending on the format: the title, subtitle, outline and cover stay, and every chapter is written again. Coloring books are not regenerated as a whole. Editing the text yourself is always free.`,
  },
];

export default function PricingPage() {
  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: jsonLd(productSchema) }}
      />
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: jsonLd(faqStructuredData(pricingFaqs)) }}
      />

      <section className="border-b border-border bg-surface py-16 lg:py-20">
        <div className="container-page mx-auto max-w-2xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wide text-primary">
            Pricing
          </p>
          <h1 className="mt-3 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl">
            Your first book is free. Pro from ${pricing.monthlyPrice}/mo.
          </h1>
          <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
            Write and read one complete book at no cost. Pro unlocks exports
            and selling, commercial rights and the coloring book studio. Pick
            the number of credits you need each month; every tier has the same
            features.
          </p>

          <p className="mt-8 text-sm text-muted-foreground">
            From ${pricing.monthlyPrice}/mo · move up a tier anytime (prorated),
            cancel anytime
          </p>
        </div>
      </section>

      <section className="py-16 lg:py-20">
        <div className="container-page">
          <PricingTable />
        </div>
      </section>

      <section className="border-y border-border bg-surface py-16 lg:py-20">
        <div className="container-page">
          <h2 className="font-display text-2xl font-bold sm:text-3xl">
            What each book costs in credits
          </h2>
          <p className="mt-3 text-muted-foreground">
            The cost is shown before anything is written. Editing the text in
            the studio is always free.
          </p>

          <div className="mt-8 overflow-x-auto rounded-2xl border border-border bg-background">
            <table className="w-full min-w-[30rem] text-left text-sm">
              <thead className="border-b border-border bg-muted">
                <tr>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    Format
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    Pages
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    Chapters
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    New book
                  </th>
                  <th scope="col" className="px-5 py-3.5 font-semibold">
                    Regenerate
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {formats.map((format) => (
                  <tr key={format.slug}>
                    <th scope="row" className="px-5 py-4 font-semibold">
                      {format.name}
                    </th>
                    <td className="px-5 py-4 text-muted-foreground">
                      {format.pages}
                    </td>
                    <td className="px-5 py-4 text-muted-foreground">
                      {format.slug === "coloring-book" ? (
                        <>
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">One scene per page</span>
                        </>
                      ) : (
                        format.chapters
                      )}
                    </td>
                    <td className="px-5 py-4 font-semibold text-primary">
                      {format.credits}
                    </td>
                    <td className="px-5 py-4 text-muted-foreground">
                      {creditsForRegeneration(format.slug) ?? (
                        <>
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not available</span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">Regenerate</span>{" "}
            writes every chapter of a finished ebook again, keeping its title,
            subtitle, outline and cover (Pro). Coloring books are not regenerated as a
            whole.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">Other actions:</span>{" "}
            rewrite one chapter {CHAPTER_REWRITE_CREDITS} credits · extra cover
            run (3 covers) {COVER_RUN_CREDITS} credits · coloring book{" "}
            {COLORING_BOOK_CREDITS} credits. If a book cannot be created or a
            rewrite, regeneration or cover run fails, its credits come back
            automatically; a new book that stops partway resumes for free.
          </p>
        </div>
      </section>

      <Faq items={pricingFaqs} />
    </>
  );
}
