import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { CHAPTER_REWRITE_CREDITS, COVER_RUN_CREDITS } from "@/lib/billing/plans";
import { UseCasePage, type UseCaseContent } from "@/components/use-case-page";

export const metadata: Metadata = pageMetadata({
  title: "AI Ebook Creator for Self-Publishing Authors",
  description:
    "Draft, typeset and cover your next KDP title without hiring a designer. Print-ready PDF, EPUB and commercial rights with Pro. Write your first book free.",
  path: "/for-authors",
});

const content: UseCaseContent = {
  eyebrow: "For self-publishing authors",
  title: "Ship the next title while the last one is still selling",
  intro:
    "Most indie authors do not stall on ideas. They stall on the 40 hours between a finished draft and a file Amazon will accept. This is the part EbookStudio removes.",
  problems: [
    {
      title: "The cover is outsourced and slow",
      body: `A freelance cover takes a week and two rounds of feedback. Cover art built from your book's subject gets you something uploadable in minutes. If it does not read well as a thumbnail, Pro runs three new covers for ${COVER_RUN_CREDITS} credits.`,
    },
    {
      title: "Formatting eats the launch week",
      body: "Chapter breaks, running heads, page numbers, a table of contents (clickable in the EPUB). The export handles all of it at KDP trim sizes so you are not fighting a layout tool.",
    },
    {
      title: "The story drifts, or one chapter falls flat",
      body: `The outline you approve stays the plan for every chapter, so a full novel follows one arc instead of drifting by chapter twelve. If one chapter still falls flat, Pro writes it again for ${CHAPTER_REWRITE_CREDITS} credits, with your note on what to change, and you can switch back to the earlier version for free.`,
    },
  ],
  outcomes: [
    "A full manuscript with an outline you approved first",
    "A cover sized and typeset for Amazon KDP",
    "Print-ready PDF plus EPUB for Kindle and Apple Books (Pro)",
    "A DOCX if you want to finish the edit in Word (Pro)",
    "Every chapter editable in the browser, for free",
    "Commercial rights on everything you generate",
  ],
  recommendedFormats: ["fiction-novel", "how-to-guide"],
};

export default function ForAuthorsPage() {
  return <UseCasePage content={content} />;
}
