import type { BookDesign } from "@/lib/book-design";

/* `pages` and `chapters` are not only display copy: targetChapterWords and
   targetChapterCount (src/lib/generation/prompts.ts) derive the length the
   writer is asked for from them, and maxChaptersForFormat (src/lib/outline.ts)
   caps an outline with the top of `chapters`. A page range must describe what
   the generator really produces (about 250 words a page, chapters capped at
   1,200 words): change one, re-check the other. */
export type EbookFormat = {
  slug: string;
  /** Typographic identity of the generated book (see book-design.ts). */
  design: BookDesign;
  name: string;
  pages: string;
  chapters: string;
  credits: number;
  regenCredits: number;
  summary: string;
  audience: string;
  highlights: string[];
};

export const formats: EbookFormat[] = [
  {
    slug: "lead-magnet",
    design: { typeface: "sans", align: "left", dropCap: false, chapterOpener: "block", runningHead: "none" },
    name: "Lead Magnet",
    pages: "8–15",
    chapters: "5–7",
    credits: 25,
    regenCredits: 13,
    summary:
      "A short, high-value giveaway that turns cold traffic into email subscribers.",
    audience: "Marketers, coaches and freelancers building a list.",
    highlights: [
      "Punchy chapters written for skimmers",
      "Opt-in ready cover and title page",
      "A last page you edit to point readers to your offer",
    ],
  },
  {
    slug: "research-report",
    design: { typeface: "serif", align: "left", dropCap: false, chapterOpener: "rule", runningHead: "rule" },
    name: "Research Report",
    pages: "20–40",
    chapters: "8–12",
    credits: 30,
    regenCredits: 15,
    summary:
      "A structured report with findings, context and takeaways your audience can act on.",
    audience: "Consultants and agencies publishing point-of-view content.",
    highlights: [
      "Chapters that state a finding, not just a topic",
      "Section intros written for scanning",
      "No invented studies or statistics",
    ],
  },
  {
    slug: "how-to-guide",
    design: { typeface: "sans", align: "left", dropCap: false, chapterOpener: "banner", runningHead: "rule" },
    name: "How-To Guide",
    pages: "30–60",
    chapters: "10–12",
    credits: 35,
    regenCredits: 18,
    summary:
      "A step-by-step manual that walks a reader from problem to result.",
    audience: "Creators selling practical knowledge on Amazon KDP or Gumroad.",
    highlights: [
      "Numbered steps with worked examples",
      "Every chapter ends on a concrete next step",
      "The common mistakes, and how to avoid them",
    ],
  },
  {
    slug: "interactive-workbook",
    design: { typeface: "sans", align: "left", dropCap: false, chapterOpener: "numeral", runningHead: "rule" },
    name: "Interactive Workbook",
    pages: "40–80",
    chapters: "10–15",
    credits: 35,
    regenCredits: 18,
    summary:
      "Exercises, prompts and reflection questions readers actually complete.",
    audience: "Coaches and therapists who want clients to do the work.",
    highlights: [
      "An exercise to close every chapter",
      "A print-ready PDF to hand to clients",
      "Every page editable before you share it",
    ],
  },
  {
    slug: "course-companion",
    design: { typeface: "sans", align: "left", dropCap: false, chapterOpener: "numeral", runningHead: "rule" },
    name: "Course Companion",
    pages: "50–120",
    chapters: "15–20",
    credits: 45,
    regenCredits: 23,
    summary:
      "A written companion that lifts completion rates for your video course.",
    audience: "Course creators on Teachable, Kajabi or Skool.",
    highlights: [
      "Chapter per lesson or module",
      "An action step to close every chapter",
      "Chapters in the order of your curriculum",
    ],
  },
  {
    slug: "fiction-novel",
    design: { typeface: "serif", align: "justify", dropCap: true, chapterOpener: "classic", runningHead: "smallcaps" },
    name: "Fiction Novel",
    /* 25 chapters at the 1,200-word cap: about 30,000 words, so about 120
       pages. The midpoint (120) keeps the per-chapter target at 1,200. */
    pages: "100–140",
    chapters: "20–30",
    credits: 60,
    regenCredits: 30,
    summary:
      "A full-length novel with an outline you approve and chapter-by-chapter prose.",
    audience: "Indie authors publishing serial fiction.",
    highlights: [
      "Outline approved before writing starts",
      "Chapters written one by one, in story order",
      "Scene-level pacing across the whole book",
    ],
  },
  {
    slug: "coloring-book",
    design: { typeface: "sans", align: "left", dropCap: false, chapterOpener: "block", runningHead: "none" },
    name: "Coloring Book",
    /* The author picks 8 to 40 pages (MIN/MAX_COLORING_PAGES in
       src/lib/coloring.ts), one drawn scene per page. Coloring books never
       go through the text prompts, so these two strings are display only. */
    pages: "8–40",
    chapters: "One per page",
    credits: 40,
    regenCredits: 20,
    summary:
      "Printable black-and-white line-art pages built around one theme.",
    audience: "Parents, teachers and creators selling activity books.",
    highlights: [
      "One scene per page with clear outlines",
      "Age-appropriate complexity",
      "Ready for KDP coloring interiors",
    ],
  },
];

export const steps = [
  {
    title: "Describe your idea in one sentence",
    body: "Tell us the topic and who it is for. That is the whole brief.",
  },
  {
    title: "Approve the title and outline",
    body: "Pick one of the suggested titles or write your own, then review the chapter outline before a single chapter is written.",
  },
  {
    title: "Watch chapters get written live",
    body: "Full prose, not summaries. Chapters are written one after another, each from its line in the outline you approved.",
  },
  {
    title: "Download store-ready files",
    body: "With Pro: a typeset PDF, an EPUB and a DOCX, plus a cover sized for Amazon KDP.",
  },
];

export const features = [
  {
    icon: "sparkles",
    title: "One sentence to a full manuscript",
    body: "From about 3,000 words for a lead magnet to about 30,000 for a novel, written chapter by chapter from the outline you approved.",
  },
  {
    icon: "layout",
    title: "Covers designed for the shelf",
    body: "Genre-aware cover art at KDP dimensions, with a title treatment that stays legible as a thumbnail.",
  },
  {
    icon: "file",
    title: "Typeset PDF, not a text dump",
    body: "Title page, table of contents, chapter breaks, running heads and page numbers.",
  },
  {
    icon: "refresh",
    title: "Regenerate a chapter or the whole book",
    // 5 = CHAPTER_REWRITE_CREDITS in src/lib/billing/plans.ts (which imports this file, hence the literal).
    body: "On Pro, write any chapter again for 5 credits, with an optional note on what to change, and switch back to the earlier version for free. Or regenerate the whole book: title, subtitle, outline and cover stay.",
  },
  {
    icon: "pencil",
    title: "Edit before you export",
    body: "Rewrite passages in your own voice, add your examples, then export when it reads like you.",
  },
  {
    icon: "shield",
    title: "Commercial licence included",
    body: "You own what you generate. Sell it on KDP, Etsy, Gumroad or your own site.",
  },
];

/* The free account and Pro. Pro is one plan sold in six credit tiers (see
   CREDIT_TIERS in src/lib/billing/plans.ts, the only source of prices):
   every tier opens the same features, only the monthly credits change.
   pricing-table.tsx appends regeneration and the monthly credit refresh to
   this list, so they are not repeated here. */
export const proFeatures = [
  "Every ebook format, paid in credits",
  "PDF, EPUB, DOCX and Amazon KDP files",
  "Coloring book studio",
  "Commercial rights on everything you generate",
];

export const freeFeatures = [
  "One complete ebook, written end to end",
  "Read every page in the studio",
  "Exports unlock with Pro",
];

export const homeFaqs = [
  {
    q: "What do I actually get?",
    a: "A full manuscript you can edit chapter by chapter, a designed cover, and, with Pro, the export files: a print-ready PDF sized for Amazon KDP, an EPUB for Kindle and Apple Books, and a DOCX if you want to finish the edit in Word.",
  },
  {
    q: "What does it cost?",
    a: "Pro starts at $29/mo for 300 credits, which covers several books a month depending on the format. Bigger tiers add credits, up to 2,000 a month for $99. You can move up a tier at any time (prorated) and cancel at any time: Pro stays active until the end of the month you paid for, and you keep every file you have already exported.",
  },
  {
    q: "Is there a free plan?",
    a: "Yes. Your first ebook is free: written end to end and readable in full on screen, no card required. Exporting the files, the coloring studio and further books come with Pro.",
  },
  {
    q: "Will I own the ebooks I create?",
    a: "Yes. You own what you create, and Pro includes a commercial licence, so you can sell your books on Amazon KDP, Etsy, Apple Books, Gumroad or your own site without paying royalties to us.",
  },
  {
    q: "What if I change my mind?",
    a: "You can cancel at any time and keep every book and file you have already exported. Write to us and we close the account and delete your data.",
  },
];

export const faqs = [
  {
    q: "Do I own the ebooks I create?",
    a: "Yes. You own what you create, and Pro includes a commercial licence, so you can sell your books on Amazon KDP, Etsy, Apple Books, Gumroad or your own website without paying royalties to us.",
  },
  {
    q: "How long does it take to generate a book?",
    a: "A lead magnet takes a few minutes. A full fiction novel takes closer to thirty minutes, because it has the most chapters and they are written one after another, in story order.",
  },
  {
    q: "Can I edit the text before publishing?",
    a: "Yes. Every chapter is editable in the browser. Most authors add their own stories and examples before exporting, which is what makes the book sound like them.",
  },
  {
    q: "What file formats do I get?",
    a: "With Pro: a print-ready PDF sized for Amazon KDP, an EPUB for Kindle and Apple Books, and a DOCX if you prefer to finish the edit in Word or Google Docs.",
  },
  {
    q: "How do credits work?",
    a: "Each format costs a fixed number of credits, shown before you start. Your balance is reset to your tier's credits at every monthly renewal; unused credits do not roll over. If a book cannot be created, or a rewrite, regeneration or cover run fails, the credits come back automatically; a new book that stops partway can be resumed for free. If you run out, you can move up a tier right away (prorated) or wait for your renewal.",
  },
  {
    q: "Can I try it before paying?",
    a: "Yes. Your first book is free: written end to end and readable in full on screen. Exporting the files, the coloring studio and further books come with Pro, from $29/mo, cancelled at any time.",
  },
];

/* Stores the book pack has a folder for (src/lib/export/pack.ts). */
export const exportTargets = [
  "Amazon KDP",
  "Apple Books",
  "Etsy",
  "Gumroad",
  "Kobo",
  "Your own site",
];
