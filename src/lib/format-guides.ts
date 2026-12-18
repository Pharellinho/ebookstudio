import type { EbookFormat } from "@/lib/content";
import { formats } from "@/lib/content";
import {
  CHAPTER_REWRITE_CREDITS,
  DEFAULT_TIER,
} from "@/lib/billing/plans";
import { DEFAULT_COLORING_PAGES, MAX_COLORING_PAGES, MIN_COLORING_PAGES } from "@/lib/coloring";
import { targetChapterCount, targetChapterWords } from "@/lib/generation/prompts";

/**
 * Long-form copy of the public format pages (/ebook-types/[slug]).
 *
 * Public, indexed text: every product fact in here must match the code.
 * Numbers come from the code wherever they can (credits from content.ts,
 * regeneration and cover prices from plans.ts, chapter count and length
 * from the generator in prompts.ts), so a price change cannot leave a
 * stale figure on these pages. No income figures, sales numbers or
 * invented statistics, ever.
 *
 * The FAQ of each page is rendered AND emitted as FAQPage JSON-LD from the
 * same array, so the two always say exactly the same thing.
 */

export type FormatFaq = { q: string; a: string };

export type FormatGuide = {
  /** The page H1: starts with the words people search for. */
  h1: string;
  /** Two or three paragraphs under the H1 block. */
  intro: string[];
  whoFor: { title: string; body: string }[];
  /** What the generator produces for this format, in prose. */
  structure: string[];
  /** Honest ways people earn with the format. No income numbers. */
  earn: { channel: string; body: string }[];
  /** How this format goes through the studio, specific to it. */
  workflow: string[];
  /** What to do by hand before publishing. */
  finishing: string[];
  faqs: FormatFaq[];
  /** Related formats, with the reason they pair well. */
  related: { slug: string; why: string }[];
  /** A blog article worth reading next, if one fits. */
  article?: string;
};

/** What the writer is really asked for, from the same functions it uses. */
export function generatorFacts(format: EbookFormat) {
  const chapters = targetChapterCount(format);
  const wordsPerChapter = targetChapterWords(format);
  const totalWords = Math.round((chapters * wordsPerChapter) / 500) * 500;
  return { chapters, wordsPerChapter, totalWords };
}

function words(n: number): string {
  return n.toLocaleString("en-US");
}

function bySlug(slug: string): EbookFormat {
  const format = formats.find((item) => item.slug === slug);
  if (!format) throw new Error(`Unknown format ${slug}`);
  return format;
}

const tier = `$${DEFAULT_TIER.price}/mo for ${words(DEFAULT_TIER.credits)} credits`;

/** The same pricing answer, worded for one written format. */
function priceAnswer(format: EbookFormat, noun: string): string {
  const perTier = Math.floor(DEFAULT_TIER.credits / format.credits);
  return `A new ${noun} costs ${format.credits} credits on Pro. The first Pro tier, ${tier}, covers ${perTier} of them in a month if you make nothing else. Your very first ebook is free: written end to end and readable in full in the studio, with exports unlocked by Pro. On Pro, rewriting one chapter costs ${CHAPTER_REWRITE_CREDITS} credits and regenerating the whole book costs ${format.regenCredits}. If the book cannot be created, or a rewrite or regeneration fails, the credits come back automatically; a book that stops partway can be resumed for free.`;
}

function leadMagnet(): FormatGuide {
  const f = bySlug("lead-magnet");
  const g = generatorFacts(f);
  return {
    h1: "AI lead magnet ebooks that grow your email list",
    intro: [
      "A lead magnet is the free ebook someone gets in exchange for their email address. It works when it solves one narrow problem quickly, so the reader finishes it, trusts you a little more, and opens your next email.",
      "EbookStudio writes the whole thing from one sentence about your topic and your reader: title, outline, every chapter and a cover. You review it, put your own examples in, and export a PDF you can attach to any opt-in form.",
    ],
    whoFor: [
      {
        title: "Coaches and consultants",
        body: "You already explain the same first steps on every discovery call. A lead magnet puts those steps in writing and sends you prospects who have read them.",
      },
      {
        title: "Freelancers and small agencies",
        body: "A short guide on a problem your clients pay you to solve shows how you think before anyone books a call.",
      },
      {
        title: "Creators with an audience but no list",
        body: "Followers on a social platform can disappear with one algorithm change. A free ebook gives them a reason to move to a list you own.",
      },
    ],
    structure: [
      `The generator plans about ${g.chapters} chapters of roughly ${words(g.wordsPerChapter)} words each, so about ${words(g.totalWords)} words in all. That lands in the ${f.pages} page range: long enough to deliver a real result, short enough to read in one sitting.`,
      "Chapters are written for skimmers: short sections, plain language and one idea at a time. The writer is told to take a position and end every chapter on something the reader can do, which is what makes a giveaway feel worth the email address.",
      "The closing chapter is the place for your offer. Edit it to point to your service, your paid product or your booking page, in your own words.",
    ],
    earn: [
      {
        channel: "Email list growth",
        body: "The main job. Upload the PDF to the email tool or landing page builder you already use and deliver it on sign-up. The list is the asset: every future launch goes to it.",
      },
      {
        channel: "Sales funnels",
        body: "A lead magnet is often the first step before a low-priced offer. If the ebook gets readers to a first result, the paid product is the natural next step.",
      },
      {
        channel: "Content upgrades",
        body: "Offer a short ebook as the extended version of a popular blog post or video, to the readers already interested in that exact topic.",
      },
      {
        channel: "Selling it later",
        body: "A strong lead magnet can grow into a paid how-to guide. Some authors also list the short version on Gumroad or Etsy at a low price, as an entry product.",
      },
    ],
    workflow: [
      "Describe the problem and the reader in one sentence. Scribe, the studio's guide, suggests a format, then offers three titles with subtitles; pick one or write your own. Review the outline, then watch the chapters being written, one after another. A lead magnet is the fastest format: it usually takes a few minutes.",
      "A first cover is drawn with the book. With Pro you export a typeset PDF with the cover on page one, which is the file most email tools and landing pages expect, plus an EPUB and a DOCX.",
    ],
    finishing: [
      "Add one example from your own work to every chapter. A specific client situation, a number you have measured yourself or an opinion you hold is what a reader remembers and what an AI draft cannot invent for you.",
      "Rewrite the last page so it leads to one clear next step. A single link converts better than a list of options.",
    ],
    faqs: [
      {
        q: "How long is a lead magnet ebook made with EbookStudio?",
        a: `The generator plans about ${g.chapters} chapters and about ${words(g.totalWords)} words, which typesets to ${f.pages} pages. Most readers finish it in one sitting, which is the point of a lead magnet.`,
      },
      {
        q: "Can I give the lead magnet away for free?",
        a: "Yes. You own what you create and Pro includes a commercial licence, so you can give the ebook away, use it in a funnel or sell it, with no royalties owed to us.",
      },
      {
        q: "Does EbookStudio send the ebook to my subscribers?",
        a: "No. EbookStudio writes and exports the book. You upload the PDF to your own email tool or landing page builder, which delivers it when someone signs up.",
      },
      {
        q: "What does a lead magnet cost?",
        a: priceAnswer(f, "lead magnet"),
      },
    ],
    related: [
      { slug: "how-to-guide", why: "The paid follow-up: the full method behind the quick win your lead magnet delivers." },
      { slug: "research-report", why: "For a more authoritative giveaway aimed at professional buyers." },
    ],
    article: "lead-magnet-ebook-that-converts",
  };
}

function researchReport(): FormatGuide {
  const f = bySlug("research-report");
  const g = generatorFacts(f);
  return {
    h1: "AI research reports and white papers for experts",
    intro: [
      "A research report sets out what you think about a subject, why, and what the reader should do about it. Consultants, agencies and B2B companies use them to show expertise to buyers who do their homework before they talk to anyone.",
      "EbookStudio drafts the full report from one sentence: a structured outline, chapters that each state a finding, and a typeset PDF. It is a point-of-view document built from reasoning, not a database of new data, and it is written that way on purpose.",
    ],
    whoFor: [
      {
        title: "Consultants",
        body: "A report on how your sector is changing, and what clients should do about it, is a document prospects forward to their colleagues.",
      },
      {
        title: "Agencies and B2B teams",
        body: "Gated reports are a classic way to collect leads from decision-makers, who expect more substance than a checklist.",
      },
      {
        title: "Analysts and independent experts",
        body: "If your knowledge is the product, a report packages it into something you can sell, license or use to open doors.",
      },
    ],
    structure: [
      `Expect about ${g.chapters} chapters of roughly ${words(g.wordsPerChapter)} words each, about ${words(g.totalWords)} words in all, in the ${f.pages} page range. Each chapter title states a finding rather than a topic, so the table of contents reads like an executive summary.`,
      "The report is typeset in a serif face with ruled chapter openers and running heads, the look readers associate with serious publications rather than marketing brochures.",
      "One rule matters more than any other here: the writer is forbidden from citing studies, surveys or statistics it cannot verify. It argues from mechanisms and conditions instead. Where your report needs numbers, add your own data or properly sourced figures before you publish.",
    ],
    earn: [
      {
        channel: "Gated lead generation",
        body: "Offer the PDF behind a form on your site or on a landing page. Readers of a report are usually further along in their decision than readers of a checklist.",
      },
      {
        channel: "Sales enablement",
        body: "Send it after a first meeting. A report that explains your point of view does part of the selling before the second call.",
      },
      {
        channel: "Paid reports",
        body: "Niche, practical reports can be sold directly on Gumroad or your own site, especially to professionals who would rather pay than spend days researching.",
      },
      {
        channel: "Authority and speaking",
        body: "A published report gives journalists, event organisers and partners something concrete to cite when they introduce you.",
      },
    ],
    workflow: [
      "Describe the question your report answers and who reads it. Choose a title, review an outline in which every chapter carries a claim, then let the chapters write in order. Read each one as it lands: you will spot where your own experience belongs.",
      "With Pro, export a typeset PDF for download or print, an EPUB and an editable DOCX that you can hand to a designer or a colleague for review.",
    ],
    finishing: [
      "Add your evidence. Client results you can share, figures from your own work, or public data you have checked yourself, each with its source. This is what turns a well-argued draft into a report people quote.",
      "Write a one-page executive summary at the front once the chapters are final. Busy readers decide from that page whether to read the rest.",
    ],
    faqs: [
      {
        q: "Does the AI invent statistics or sources?",
        a: "It is instructed not to. The writer may not cite a study, a survey or a percentage attributed to a source, and argues from mechanisms instead. Any data you want in the report, add it yourself with its source.",
      },
      {
        q: "How long is a research report?",
        a: `About ${g.chapters} chapters and about ${words(g.totalWords)} words, which typesets to ${f.pages} pages.`,
      },
      {
        q: "Can I put my company branding on it?",
        a: "You choose the title, subtitle and author name, and you can generate new covers. For full brand layouts, export the DOCX and finish it in Word or with a designer.",
      },
      {
        q: "What does a research report cost?",
        a: priceAnswer(f, "research report"),
      },
    ],
    related: [
      { slug: "lead-magnet", why: "A shorter, faster giveaway when the audience is broader." },
      { slug: "how-to-guide", why: "When the reader needs the steps, not just the argument." },
    ],
    article: "how-to-write-an-ebook-with-ai",
  };
}

function howToGuide(): FormatGuide {
  const f = bySlug("how-to-guide");
  const g = generatorFacts(f);
  return {
    h1: "AI how-to guide ebooks you can sell on Amazon KDP",
    intro: [
      "A how-to guide takes a reader from a problem to a result, one step at a time. It is the most common kind of non-fiction ebook sold on Amazon KDP, Gumroad and Etsy, because people will pay for a clear path through something they are stuck on.",
      "EbookStudio writes the full guide from one sentence about the skill and the reader. You get a planned sequence of chapters, step-by-step prose and store-ready files, then you add the experience that makes it yours.",
    ],
    whoFor: [
      {
        title: "Practitioners with a skill to teach",
        body: "Gardeners, bookkeepers, developers, cooks, trainers: if people ask you how you do it, a guide answers once for everyone.",
      },
      {
        title: "Self-publishers building a catalogue",
        body: "Practical guides in focused niches are a reliable way to build a list of titles on Amazon KDP, one subject at a time.",
      },
      {
        title: "Service businesses",
        body: "A guide to doing it yourself brings you the customers who would rather have it done for them.",
      },
    ],
    structure: [
      `The generator plans about ${g.chapters} chapters of roughly ${words(g.wordsPerChapter)} words each, about ${words(g.totalWords)} words in total, which typesets to ${f.pages} pages. That is a substantial book, not a pamphlet.`,
      "The outline follows the order a learner needs, from setting up to getting a result. Chapters explain why each step works and where people usually go wrong, and close on a concrete thing to do next.",
      "Inside the chapters, the writer is told to prefer thresholds and conditions over vague advice: not 'water regularly' but when, how much and what tells you it is too much. A table appears only when it compares things along the same axes.",
    ],
    earn: [
      {
        channel: "Amazon KDP, Kindle and paperback",
        body: "The book pack includes an EPUB for the Kindle store and, once the book reaches KDP's 24-page minimum, a 6 x 9 in paperback interior and a full print cover. Check your price with the royalty calculator before you list.",
      },
      {
        channel: "Gumroad and your own site",
        body: "Selling the PDF directly keeps you in contact with buyers, who can then join your list for the next book.",
      },
      {
        channel: "Etsy",
        body: "Practical digital guides sell on Etsy too, especially in craft, home and hobby niches where buyers already browse for downloads.",
      },
      {
        channel: "A bonus for a service or course",
        body: "Include the guide with a paid service or course, so clients arrive prepared and need less hand-holding.",
      },
    ],
    workflow: [
      "Describe the result your reader wants and where they are starting from. Pick a title, review the outline, and the chapters are written in order, each from its line in the outline. Edit any page yourself as you go.",
      "On Pro, if a chapter misses the mark, rewrite it with a note such as 'more beginner-friendly' or 'add a worked example', and switch back to the previous version for free if you preferred it.",
    ],
    finishing: [
      "Test the steps. Follow your own guide, or watch someone else follow it, and fix every place where a step assumes something the reader does not know.",
      "Add photos, screenshots or diagrams in the DOCX if your subject needs them. Visual steps are where a practical guide earns its reviews.",
    ],
    faqs: [
      {
        q: "Can I publish an AI-written how-to guide on Amazon KDP?",
        a: "Yes, as long as it follows KDP's content guidelines. KDP asks you to declare AI-generated content when you publish, and the copyright page of your exported book states that it was written with the assistance of AI and reviewed by the author.",
      },
      {
        q: "How many pages is the guide?",
        a: `About ${g.chapters} chapters and about ${words(g.totalWords)} words, which typesets to ${f.pages} pages. The free word-count-to-pages tool shows how a word count translates at other trim sizes.`,
      },
      {
        q: "Can I change a chapter I do not like?",
        a: `Yes. Edit it yourself for free at any time. On Pro you can also have it written again for ${CHAPTER_REWRITE_CREDITS} credits, with an optional note on what to change, and switch back to the earlier version for free.`,
      },
      {
        q: "What does a how-to guide cost?",
        a: priceAnswer(f, "how-to guide"),
      },
    ],
    related: [
      { slug: "interactive-workbook", why: "Pair the guide with exercises so readers practise each step." },
      { slug: "lead-magnet", why: "Give away the first steps for free to build the list that buys the full guide." },
    ],
    article: "pricing-your-first-kdp-ebook",
  };
}

function workbook(): FormatGuide {
  const f = bySlug("interactive-workbook");
  const g = generatorFacts(f);
  return {
    h1: "AI workbook generator for coaching and self-study",
    intro: [
      "A workbook is a book the reader writes in. Each chapter teaches one idea, then asks the reader to apply it to their own situation through prompts, reflection questions and exercises.",
      "EbookStudio drafts the whole workbook from one sentence, plans it around exercises, and exports a print-ready PDF you can hand to clients or sell as a printable.",
    ],
    whoFor: [
      {
        title: "Coaches",
        body: "Clients who do the work between sessions get further. A workbook gives them structure for the week and gives your sessions material to discuss.",
      },
      {
        title: "Therapists and wellbeing practitioners",
        body: "Reflection exercises and journaling prompts that clients can complete at home, in your framework and your language.",
      },
      {
        title: "Teachers and trainers",
        body: "Practice material that follows your lessons, for a class, a workshop or a cohort.",
      },
    ],
    structure: [
      `The generator plans about ${g.chapters} chapters of roughly ${words(g.wordsPerChapter)} words each, about ${words(g.totalWords)} words, in the ${f.pages} page range. The outline is built so each chapter closes on an exercise.`,
      "Each chapter explains the idea in prose first, then turns it into something the reader does: a question to answer, a list to make, a small experiment to run during the week.",
      "Chapters open with their number set as a design element, which makes the sections easy to find when a client flips back through a printed copy.",
    ],
    earn: [
      {
        channel: "Coaching packages",
        body: "Include the workbook in a programme. A printed or PDF workbook makes a package feel complete and gives clients something to keep.",
      },
      {
        channel: "Etsy printables",
        body: "Printable workbooks and planners are a well-established category on Etsy. Sell the PDF as an instant download.",
      },
      {
        channel: "Amazon KDP paperback",
        body: "People who want to write in a workbook often prefer paper. The pack includes a 6 x 9 in paperback interior once the book reaches KDP's 24-page minimum.",
      },
      {
        channel: "Courses and workshops",
        body: "Hand the workbook to participants as the practical half of a live workshop or an online course.",
      },
    ],
    workflow: [
      "Describe the change your reader is working on and who they are. Choose a title, review the outline, then watch the chapters being written. Edit any prompt or exercise so it matches the way you work with clients.",
      "With Pro, export the PDF for print or digital use, the EPUB, and a DOCX in which you can add lines, boxes or tables for written answers.",
    ],
    finishing: [
      "Do every exercise yourself before you hand it out. If you cannot answer a prompt in ten minutes, a client will not either: make it smaller.",
      "Leave room to write. In the DOCX, add answer lines or blank space after each exercise before you print, so readers can complete it on the page.",
    ],
    faqs: [
      {
        q: "Are the exercises editable?",
        a: "Yes. Every page is editable in the studio before you export, and the DOCX lets you rework the layout in Word, for example to add answer lines.",
      },
      {
        q: "Can I print the workbook for my clients?",
        a: "Yes. With Pro you get a print-ready PDF. You own what you create and Pro includes a commercial licence, so you can print it, include it in a paid programme or sell it.",
      },
      {
        q: "How long is a workbook?",
        a: `About ${g.chapters} chapters and about ${words(g.totalWords)} words, which typesets to ${f.pages} pages.`,
      },
      {
        q: "What does a workbook cost?",
        a: priceAnswer(f, "workbook"),
      },
    ],
    related: [
      { slug: "course-companion", why: "When the exercises follow a video course module by module." },
      { slug: "how-to-guide", why: "The teaching half: the method the workbook helps readers practise." },
    ],
    article: "how-to-write-an-ebook-with-ai",
  };
}

function courseCompanion(): FormatGuide {
  const f = bySlug("course-companion");
  const g = generatorFacts(f);
  return {
    h1: "AI course companion ebooks for online courses",
    intro: [
      "A course companion is the written version of your course: one chapter per lesson or module, in the order of your curriculum, with an action step at the end of each. Students read it before a lesson, review with it afterwards, and keep it when the course is over.",
      "EbookStudio writes it from one sentence describing your course and your students. Describe the modules in that sentence and the outline follows them.",
    ],
    whoFor: [
      {
        title: "Course creators",
        body: "Creators on Teachable, Kajabi, Skool or any other platform who want students to have something to read, not just videos to watch.",
      },
      {
        title: "Cohort and workshop leaders",
        body: "Live programmes run better when everyone has the same reference material between sessions.",
      },
      {
        title: "Experts turning a course into a book",
        body: "A course you have already taught is a tested curriculum. The companion is often the first draft of a book you can publish separately.",
      },
    ],
    structure: [
      `This is one of the longest formats. The generator plans about ${g.chapters} chapters of roughly ${words(g.wordsPerChapter)} words, about ${words(g.totalWords)} words in all, in the ${f.pages} page range.`,
      "Chapters follow your curriculum, one per lesson or module, and each closes on an action step the student can complete before the next lesson.",
      "Numbered chapter openers make it easy to match a chapter to its lesson, on screen or in print.",
    ],
    earn: [
      {
        channel: "A bonus that sells the course",
        body: "A companion ebook is a tangible bonus on a sales page, and it helps students who learn better from text than from video.",
      },
      {
        channel: "A higher-priced tier",
        body: "Some creators keep the companion for a premium version of the course, alongside extras such as live calls.",
      },
      {
        channel: "A standalone book",
        body: "Publish it on Amazon KDP or Gumroad. Readers who like the book are natural buyers of the course itself.",
      },
      {
        channel: "A lead magnet from one chapter",
        body: "Give away a single chapter as a free sample to people considering the course.",
      },
    ],
    workflow: [
      "Describe your course, its students and its modules. Pick a title, review the outline against your curriculum, then let the chapters write in order. Expect a longer wait than for a short format: chapters are written one after another.",
      "With Pro, export a PDF for your course platform's downloads area, an EPUB for students who read on phones or e-readers, and a DOCX for further editing.",
    ],
    finishing: [
      "Match the terms. Use the exact names, frameworks and examples you use in your videos, so students recognise them in the text.",
      "Add timestamps or lesson links where useful, so a student reading a chapter can jump to the matching video.",
    ],
    faqs: [
      {
        q: "Can the chapters follow my course modules?",
        a: "Yes. Describe your modules when you describe the book, and review the outline before any chapter is written. Every chapter is editable afterwards.",
      },
      {
        q: "Can I sell the companion as a separate book?",
        a: "Yes. You own what you create and Pro includes a commercial licence, so you can include it with your course, sell it on its own on Amazon KDP or Gumroad, or both.",
      },
      {
        q: "How long is a course companion?",
        a: `About ${g.chapters} chapters and about ${words(g.totalWords)} words, which typesets to ${f.pages} pages.`,
      },
      {
        q: "What does a course companion cost?",
        a: priceAnswer(f, "course companion"),
      },
    ],
    related: [
      { slug: "interactive-workbook", why: "Exercises for students to complete between lessons." },
      { slug: "lead-magnet", why: "A free short ebook that brings new students to the course." },
    ],
    article: "how-to-write-an-ebook-with-ai",
  };
}

function novel(): FormatGuide {
  const f = bySlug("fiction-novel");
  const g = generatorFacts(f);
  return {
    h1: "AI novel writer: draft a full fiction book",
    intro: [
      "A novel is the longest thing EbookStudio writes. From a one-sentence premise it proposes titles, plans a chapter-by-chapter outline you approve, then writes every chapter in story order.",
      "Treat the result as a complete first draft. It gives you the shape of the whole story, which is the hardest part to get on paper. The revision that makes it your book is still yours to do.",
    ],
    whoFor: [
      {
        title: "Indie authors",
        body: "Writers who publish in a series and want to get from premise to full draft faster, then spend their time on revision.",
      },
      {
        title: "Serial fiction writers",
        body: "Authors who publish chapter by chapter on their own site or newsletter and need a planned arc behind it.",
      },
      {
        title: "First-time novelists",
        body: "Seeing a whole draft of your idea, beginning to end, is a practical way to learn what your story needs.",
      },
    ],
    structure: [
      `The generator plans about ${g.chapters} chapters of up to ${words(g.wordsPerChapter)} words each, about ${words(g.totalWords)} words, which typesets to ${f.pages} pages. That is the length of a short novel or a novella, a common size for series fiction.`,
      "Chapters are written one by one, in story order, each from its line in the outline and with the titles of the chapters before it, so the story keeps moving forward.",
      "The book is typeset like a printed novel: a serif face, justified text, a drop cap at each chapter opening and small-capital running heads.",
    ],
    earn: [
      {
        channel: "Amazon KDP, Kindle and paperback",
        body: "The pack includes an EPUB for the Kindle store and a 6 x 9 in paperback interior with a full print cover. Run your list price through the royalty calculator first.",
      },
      {
        channel: "Apple Books and Kobo",
        body: "The same EPUB goes to other ebook stores, so readers outside Amazon can find you too.",
      },
      {
        channel: "Your own site or newsletter",
        body: "Sell the ebook directly or publish it in instalments to build a readership that follows you from book to book.",
      },
    ],
    workflow: [
      "Give your premise, genre and main character in one sentence. Pick a title, then read the outline carefully: it is the plot, and it is fixed once writing starts. Writing a full novel takes the longest of any format, closer to half an hour than a few minutes.",
      `On Pro, rewrite any chapter for ${CHAPTER_REWRITE_CREDITS} credits with a note ('more tension', 'end on the reveal'), or regenerate the whole book from the same outline for ${f.regenCredits} credits, keeping the title, subtitle and cover.`,
    ],
    finishing: [
      "Revise for voice. Read the draft aloud, rewrite the dialogue so each character sounds different, and add the details only you would think of.",
      "Check continuity: names, timelines and what each character knows at each point. Long drafts drift, whoever writes them.",
    ],
    faqs: [
      {
        q: "How long is the novel?",
        a: `About ${g.chapters} chapters and about ${words(g.totalWords)} words, which typesets to ${f.pages} pages: the length of a short novel or novella.`,
      },
      {
        q: "Do I approve the plot before writing starts?",
        a: "Yes. You review the full chapter outline before a single chapter is written. Once writing starts the outline is fixed, so a whole-book regeneration keeps the same plot.",
      },
      {
        q: "Can I publish the novel on Amazon?",
        a: "Yes, within KDP's content guidelines. KDP asks you to declare AI-generated content at upload, and your exported book's copyright page states that it was written with the assistance of AI and reviewed by the author.",
      },
      {
        q: "What does a novel cost?",
        a: priceAnswer(f, "novel"),
      },
    ],
    related: [
      { slug: "coloring-book", why: "A companion coloring book for younger readers of a children's story." },
      { slug: "how-to-guide", why: "Non-fiction in a niche you know, to grow a catalogue alongside your fiction." },
    ],
    article: "pricing-your-first-kdp-ebook",
  };
}

function coloringBook(): FormatGuide {
  const f = bySlug("coloring-book");
  const perTier = Math.floor(DEFAULT_TIER.credits / f.credits);
  return {
    h1: "AI coloring book generator for printable KDP books",
    intro: [
      "A coloring book is a set of black-and-white line drawings around one theme, printed for people to colour in. Coloring books for children and adults are a popular category of print books on Amazon KDP and of printables on Etsy.",
      "EbookStudio's coloring studio plans the pages from your theme, draws each one as clean outlines, and exports print-ready files. It is a separate studio from the ebook writer, included with Pro.",
    ],
    whoFor: [
      {
        title: "Parents and teachers",
        body: "A themed book for a class, a birthday or a rainy weekend, at the level of the children who will use it.",
      },
      {
        // Not "low-content": KDP's help lists coloring books as not generally low-content.
        title: "Activity book publishers",
        body: "Authors who publish activity books on Amazon KDP and want to test themes quickly.",
      },
      {
        title: "Etsy sellers",
        body: "Printable coloring pages sold as instant downloads, alone or in themed bundles.",
      },
    ],
    structure: [
      `You choose between ${MIN_COLORING_PAGES} and ${MAX_COLORING_PAGES} pages (${DEFAULT_COLORING_PAGES} by default), one drawn scene per page, at 8.5 x 11 in, the standard coloring-book size on Amazon KDP.`,
      "You also choose the audience, from ages 3 to 5 up to adults, and a line style: simple and bold, with thick outlines and big areas to fill, or detailed, with finer lines and more to colour.",
      "An option prints a blank page behind every picture, so markers never bleed through onto the next drawing.",
    ],
    earn: [
      {
        channel: "Amazon KDP paperback",
        body: "Once the book reaches KDP's 24-page minimum, the pack includes the KDP interior and cover PDFs, ready to upload as a paperback.",
      },
      {
        channel: "Etsy printables",
        body: "Sell the printable PDF, or individual pages from the PNG files, as instant downloads.",
      },
      {
        channel: "A free gift",
        body: "Give a few pages away to grow an email list of parents, teachers or hobbyists, then sell them the full book.",
      },
    ],
    workflow: [
      "Give the studio a theme, the age band and the line style. It plans every page as a short scene description, which you review and adjust before anything is drawn. Then the pages are drawn, a few at a time.",
      "A page you do not like can be redrawn without spending more credits, within a set allowance for each book. Coloring books are redrawn page by page rather than regenerated as a whole.",
    ],
    finishing: [
      "Print one copy at home before you publish. Lines that look fine on screen can be too thin or too dense on paper.",
      "Order the pages so the book flows, from simple scenes to busier ones, and keep the theme consistent from cover to last page.",
    ],
    faqs: [
      {
        q: "Is the coloring book studio included in the free account?",
        a: "No. The coloring studio is part of Pro. The free account includes one written ebook.",
      },
      {
        q: "What files do I get?",
        a: "A printable PDF, a PNG of every page and, once the book reaches KDP's 24-page minimum, the Amazon KDP interior and cover PDFs.",
      },
      {
        q: "Can I sell the coloring books I make?",
        a: "Yes. You own what you create and Pro includes a commercial licence, so you can sell the book on Amazon KDP, Etsy or your own site.",
      },
      {
        q: "What does a coloring book cost?",
        a: `A coloring book costs ${f.credits} credits on Pro, up to ${MAX_COLORING_PAGES} pages. The first Pro tier, ${tier}, covers ${perTier} of them in a month if you make nothing else. Redrawing a page you do not like costs nothing extra, within a set allowance for each book.`,
      },
    ],
    related: [
      { slug: "interactive-workbook", why: "Activity pages with writing prompts, for older children and adults." },
      { slug: "fiction-novel", why: "A story to go with the drawings." },
    ],
    article: "how-to-make-a-coloring-book-for-kdp-with-ai",
  };
}

const builders: Record<string, () => FormatGuide> = {
  "lead-magnet": leadMagnet,
  "research-report": researchReport,
  "how-to-guide": howToGuide,
  "interactive-workbook": workbook,
  "course-companion": courseCompanion,
  "fiction-novel": novel,
  "coloring-book": coloringBook,
};

export function formatGuide(slug: string): FormatGuide | null {
  return builders[slug]?.() ?? null;
}
