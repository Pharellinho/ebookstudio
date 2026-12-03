import type { Metadata } from "next";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, pageMetadata } from "@/lib/seo";
import { Hero } from "@/components/sections/hero";
import { Examples } from "@/components/sections/examples";
import { Features } from "@/components/sections/features";
import { HowItWorks } from "@/components/sections/how-it-works";
import { Platforms } from "@/components/sections/platforms";
import { Faq, faqStructuredData } from "@/components/sections/faq";
import { Cta } from "@/components/sections/cta";
import { PricingTable } from "@/components/sections/pricing-table";
import { Reveal } from "@/components/ui/reveal";

export const metadata: Metadata = pageMetadata({
  // Absolute: the title already starts with the brand. "AI ebook generator"
  // was in the home title before the Dec 2026 copy pass and is the head term
  // the page ranks for: keep it here (not in DEFAULT_TITLE, used site-wide).
  title: `${DEFAULT_TITLE} (AI ebook generator)`,
  absoluteTitle: true,
  description: DEFAULT_DESCRIPTION,
  path: "/",
});

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(faqStructuredData()),
        }}
      />
      <Hero />
      <Examples />
      <HowItWorks />
      <Features />
      <Platforms />
      <Faq />
      <section id="pricing" className="py-28 lg:py-40">
        <div className="container-page">
          <div className="mx-auto max-w-2xl text-center">
            <Reveal as="p" className="eyebrow-pill">
              Pricing
            </Reveal>
            <Reveal
              as="h2"
              delay={70}
              className="mt-6 font-display text-4xl font-semibold tracking-[-0.03em] sm:text-5xl"
            >
              Start free. Pay when you&apos;re ready to sell.
            </Reveal>
          </div>
          <Reveal delay={140} className="mt-16">
            <PricingTable compact />
          </Reveal>
        </div>
      </section>
      <Cta />
    </>
  );
}
