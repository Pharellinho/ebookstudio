/**
 * Blog articles. Public, indexed text: no invented statistics, studies,
 * quotes or income figures. A number is allowed only when the reader can
 * check it (a store's published rule, simple arithmetic on it).
 *
 * A body block is a paragraph, or `{ heading }` for a section title (h2).
 * The reading time is computed from the words, never written by hand.
 */
export type PostBlock = string | { heading: string };

export type Post = {
  slug: string;
  title: string;
  description: string;
  /** ISO date of first publication. */
  date: string;
  /** ISO date of the last substantial rewrite, if any. */
  updated?: string;
  body: PostBlock[];
  /** Internal pages worth reading next. */
  related: { label: string; href: string }[];
};

const WORDS_PER_MINUTE = 225;

export function postWordCount(post: Post): number {
  const text = post.body
    .map((block) => (typeof block === "string" ? block : block.heading))
    .join(" ");
  return text.split(/\s+/).filter(Boolean).length;
}

/** "6 min read", from the article's own length. */
export function readingTime(post: Post): string {
  const minutes = Math.max(1, Math.ceil(postWordCount(post) / WORDS_PER_MINUTE));
  return `${minutes} min read`;
}

export const posts: Post[] = [
  {
    slug: "how-to-write-an-ebook-with-ai",
    title: "How to write an ebook with AI without it sounding like AI",
    description:
      "A practical workflow for using an AI ebook generator: what to automate, what to write yourself, and where readers notice the difference.",
    date: "2026-07-28",
    updated: "2026-12-03",
    body: [
      "The failure mode of AI-written books is not bad grammar. It is flatness: every chapter the same length, every paragraph the same shape, no specific story anywhere. Readers cannot always name it, but they stop reading, and a book nobody finishes earns no reviews, no referrals and no second sale.",
      "The good news is that flatness has causes you can fix. This article walks through a workflow that uses AI for what it does well and keeps you in charge of what it cannot do: the experience, the opinions and the examples that make a book worth paying for.",
      { heading: "Why AI drafts read flat" },
      "A language model writes the most likely next sentence. Left alone, it gravitates to the middle of everything it has read about your topic: safe claims, balanced sections, a tidy summary at the end of each part. The result is accurate enough and forgettable.",
      "Three habits give it away. Every section has the same rhythm, usually a claim, an explanation and a recap. The examples are generic, the kind that would fit any book on the subject. And the text never takes a side, because taking a side is a risk the model has learned to avoid.",
      "None of this is a reason to avoid AI. It is a reason to be clear about the division of labour.",
      { heading: "Divide the work: structure and drafting versus judgement" },
      "Let the model handle structure, coverage and the first draft of the prose. Those are the parts that take the longest and benefit least from your personal touch. A competent draft of a 10,000-word guide is days of typing that you no longer have to do.",
      "Keep for yourself the moments where a specific example, a number from your own work or an opinion earns the reader's trust. In most chapters there are only two or three such moments. Finding them and filling them is the job.",
      "A useful test: if a paragraph would be equally true in someone else's book on the same subject, it is a candidate for your own material. If it is specific to how you work, it is already doing its job.",
      { heading: "Start with the outline, not the prose" },
      "If the table of contents is generic, no amount of rewriting saves the chapters underneath it. Spend your first half hour on the outline before a single chapter is written.",
      "Read each chapter title and ask whether you could find it on the first page of a search result. If you could, cut it or replace it with something only you would think to include: the mistake you see clients make every week, the step everybody skips, the tool you stopped using and why.",
      "Then check the order. A good outline follows the reader's journey, from where they are now to the result they want. A weak one follows the order of a textbook. Chapter titles should promise something concrete. 'Pricing your services' is a topic. 'Raise your rate before your next client, not after' is a chapter.",
      "In EbookStudio, you review the full outline before writing starts, and every chapter is written from its line in that outline. That makes the outline the cheapest place to fix the book.",
      { heading: "Draft fast, then edit in three passes" },
      "Once the chapters exist, resist the urge to polish line by line from page one. Edit in passes, each with a single goal.",
      "The first pass is structure. Read the book quickly, start to finish, and note where a chapter repeats an earlier one, where a step is missing and where the order feels wrong. Fix those before anything else, because sentence-level editing on a chapter you later delete is wasted time.",
      "The second pass is substance. Go chapter by chapter and add what only you know: a client story with the details changed, a mistake you made yourself, a threshold you have learned the hard way. One concrete scene or worked example per chapter is enough to change how the whole book feels.",
      "The third pass is rhythm. Vary paragraph length. Cut the summary sentence at the end of each section, because that is the most common tell. Turn a few long sentences into short ones. Read the opening of each chapter aloud: if it sounds like a presentation, rewrite it as if you were explaining it to one person across a table.",
      { heading: "The tells to remove" },
      "Some patterns mark a text as machine-written more than others. Repeated lists in the form 'bold term, colon, explanation' are the clearest. Constructions such as 'it is not just X, it is Y' are close behind. So are filler openers like 'In today's world', and sentences that announce what the next paragraph will say instead of saying it.",
      "Watch for invented authority too. A sentence that begins 'studies show' or 'according to research', with no source you can check, damages trust in everything around it. Either find and cite the real source, or describe the mechanism in your own words and drop the claim of evidence.",
      "EbookStudio's writer is instructed to avoid these patterns and is told never to cite studies or statistics on its own. That reduces the cleanup, but it does not replace your read-through.",
      { heading: "Check the facts and disclose honestly" },
      "An AI draft can be confidently wrong, especially about prices, rules, dates and anything local or recent. Check every factual claim a reader might act on. If the book gives medical, legal or financial guidance, have it reviewed by someone qualified, or narrow its scope.",
      "Be open about how the book was made. Amazon KDP asks you to declare AI-generated content when you publish, and readers generally care more about whether the book helps them than about the tools behind it. A short line on the copyright page is enough.",
      { heading: "What this looks like in practice" },
      "Describe the book in one sentence: the topic and the reader. Choose a title. Rework the outline in your head until every chapter is one you would defend. Let the chapters be written. Then spend your time on the three passes, focusing most of it on the second.",
      "If a chapter is weak after your edits, it is often faster to regenerate it with a clear instruction, such as 'more examples for beginners' or 'take a firmer position on pricing', than to rewrite it from scratch. Keep the version you prefer.",
      "Done this way, AI takes over most of the drafting and you spend your hours on the parts that make the book yours. That trade is why AI ebook tools work well for practitioners with something to say, and poorly for anyone hoping the tool will supply the expertise.",
    ],
    related: [
      { label: "The seven ebook formats and what each one produces", href: "/ebook-types" },
      { label: "How-to guide ebooks", href: "/ebook-types/how-to-guide" },
      { label: "Word count to pages converter", href: "/tools/word-count-to-pages" },
    ],
  },
  {
    slug: "lead-magnet-ebook-that-converts",
    title: "The lead magnet ebook structure that actually converts",
    description:
      "Most lead magnets are ignored because they promise education. The ones that build lists deliver one finished outcome in under fifteen pages.",
    date: "2026-07-14",
    updated: "2026-12-03",
    body: [
      "A lead magnet is not a short book. It is a promise that gets kept quickly. The moment it reads like a course, people still download it, but far fewer read it, and an unread lead magnet builds no trust.",
      "This article covers how to choose the promise, how to structure the ebook around it, how long it should be and how to end it so the reader takes the next step with you.",
      { heading: "What a lead magnet is for" },
      "The job of a lead magnet is not to teach everything you know. It is to start a relationship. Someone gives you their email address in exchange for something useful. If the useful thing delivers quickly, they open your next email. If it does not, they forget who you are.",
      "That changes how you judge it. A lead magnet succeeds when it is read and acted on, not when it is downloaded. Everything in its structure should serve that: a narrow promise, a fast path to a result, and an obvious next step.",
      { heading: "Pick one outcome the reader can reach the same day" },
      "The strongest lead magnets promise a single, finished outcome. Not 'everything about email marketing', but 'your first welcome email, written and scheduled'. Not 'a guide to healthy eating', but 'a week of dinners planned and a shopping list ready'.",
      "A good test is whether the reader can complete it in one sitting, with what they already have. If they need to buy a tool, learn a new skill or wait a week to see results, the promise is too big for a lead magnet. Save it for a paid product.",
      "The outcome should also lead naturally to what you sell. If you are a copywriter, a lead magnet about writing a better headline attracts people who care about copy. A lead magnet about productivity attracts people who will never hire you.",
      { heading: "A structure that works" },
      "Most effective lead magnets follow the same simple shape, whatever the subject.",
      "Open by naming the problem in the reader's own words. One page is enough. Describe the situation they are in and what it costs them, so they know straight away that the ebook is for them.",
      "Then walk the steps. Four to six short chapters, each covering one step towards the outcome. Every chapter should end on something the reader does, not something they think about. Specific beats complete: one clear method is better than a survey of five.",
      "Add one example from your own work. A short before-and-after, a client situation with the details changed, a mistake you made. This is what makes the reader believe you can help them further.",
      "Close with a summary of the steps as a checklist, followed by a single call to action. More on that below.",
      { heading: "Length is a feature" },
      "Eight to fifteen pages signals that you respect the reader's time. It can be read over a coffee. Anything much longer starts to ask for a commitment the reader has not agreed to yet, and they put it aside for later, which usually means never.",
      "If you find yourself with more to say, that is good news: you have the material for a paid guide. Keep the lead magnet focused and move the rest into the product it leads to.",
      "Short does not mean thin. Every page should carry something useful. Cut introductions that repeat the title, generic advice the reader has seen elsewhere and any section that exists only to look thorough.",
      { heading: "Make it easy to read on a phone" },
      "Many people open a lead magnet on a phone, straight from the confirmation email. Short paragraphs, clear headings and a clean PDF make a real difference. Avoid dense tables and tiny type. Put the cover on the first page, so the file looks finished the moment it opens.",
      { heading: "The call to action" },
      "The call to action should be the natural next step after the outcome you just delivered, not a generic booking link. If the guide helped them write a first draft, the offer is an edit. If it helped them plan a week of meals, the offer is a month of plans.",
      "Use one call to action, not several. A page with a booking link, a course, a community and a social profile gives the reader four decisions to make, and most people make none.",
      "Write it in the same voice as the rest of the ebook. After fifteen helpful pages, a sudden hard sell feels like a bait and switch. A plain sentence that says what the next step is, who it is for and how to take it is enough.",
      { heading: "Delivering it" },
      "Upload the PDF to the email tool or landing page builder you already use and send it automatically on sign-up. Then follow it with a short sequence of emails that build on the outcome: a common mistake, a story, an answer to a question readers ask. The lead magnet opens the conversation. The emails continue it.",
      { heading: "A quick checklist" },
      "Before you publish, check that the title promises one specific outcome, that the reader can reach it the same day, that every chapter ends on an action, that at least one example comes from your own experience, that the ebook stays under about fifteen pages and that it ends on exactly one next step.",
      "Get those right and the length, design and delivery matter less than you think. Get them wrong and no cover will save it.",
    ],
    related: [
      { label: "Lead magnet ebooks in EbookStudio", href: "/ebook-types/lead-magnet" },
      { label: "How-to guides: the paid follow-up", href: "/ebook-types/how-to-guide" },
      { label: "Pricing and credits", href: "/pricing" },
    ],
  },
  {
    slug: "pricing-your-first-kdp-ebook",
    title: "Pricing your first KDP ebook: the $2.99 floor and why it exists",
    description:
      "Amazon's royalty plans create a hard pricing boundary. Here is how to think about price, page count and royalty together.",
    date: "2026-06-30",
    updated: "2026-12-03",
    body: [
      "Amazon pays a 70% royalty on a Kindle ebook only when its list price sits between $2.99 and $9.99 on the US store. Outside that window you drop to the 35% plan. That single rule shapes almost every indie pricing decision, and it is worth understanding before you list your first title.",
      "This article explains the two royalty plans, the arithmetic behind the $2.99 floor, when a higher price can make sense and how paperbacks and KDP Select fit in. Amazon changes its terms from time to time, so check the current figures in your KDP account before you set a price.",
      { heading: "The two royalty plans" },
      "On the 35% plan, you receive 35% of the list price. There is no delivery charge, and the plan is available across a wide range of prices.",
      "On the 70% plan, you receive 70% of the list price, minus a delivery cost based on the size of your book file. On the US store that cost is charged per megabyte, so a text-only ebook costs very little to deliver while an ebook full of images costs more. The 70% plan also comes with conditions: the price must sit in the $2.99 to $9.99 window, the ebook must be priced below its print edition, and some marketplaces add their own requirements.",
      { heading: "The arithmetic behind the $2.99 floor" },
      "Take a short ebook with a file of about one megabyte. At $0.99 on the 35% plan, you keep about 35 cents a sale. At $2.99 on the 70% plan, 70% of the price is about $2.09, and after a small delivery charge you keep a little under $2.",
      "That means you need roughly five or six sales at $0.99 to earn what one sale earns at $2.99. Cheap pricing rarely produces that much extra volume on its own. For most indie authors, $2.99 is the sensible floor for anything that is not deliberately a loss leader.",
      "The $0.99 price still has uses: a first book in a series, a short-term promotion or a sample designed to bring readers to the rest of your catalogue. Use it as a deliberate tactic, not as a default.",
      { heading: "Above $9.99, the maths flips" },
      "Past $9.99, the 70% plan is no longer available and you fall back to 35%. A $9.99 ebook on the 70% plan pays nearly $7 a sale after a small delivery charge. A $14.99 ebook on the 35% plan pays about $5.25, which is less.",
      "To earn more per sale above the window, you need to go noticeably higher. At $19.99 on the 35% plan, you keep about $7, roughly the same as $9.99 at 70%. So pricing above the window only makes sense when the book is professional reference material, the audience expects to pay more and fewer sales at a higher price still serve your goals.",
      "For most first titles, the window between $2.99 and $9.99 is where you want to be.",
      { heading: "How length and genre affect price" },
      "Readers judge price against what they expect from the category. A short practical guide is usually priced at the lower end of the window. A full-length novel in a popular genre often sits a little higher, and a detailed professional handbook higher still.",
      "Page count matters less than perceived value. A 40-page guide that solves an expensive problem can justify a higher price than a 200-page book that wanders. Look at the bestsellers in your exact category, note their prices and lengths, and position yourself among them rather than below them.",
      "If you are not sure how long your book will be in print, a word count converter gives a good estimate. A 6 x 9 inch paperback holds roughly 300 words a page, more or less depending on the font size and layout.",
      { heading: "Paperbacks are priced differently" },
      "Paperback royalties work on a different formula: a percentage of the list price, minus the printing cost. The printing cost depends on the page count, the trim size and whether the interior is black and white or colour. A longer book costs more to print, so its minimum viable price is higher.",
      "Amazon's paperback royalty rates and thresholds change over time, so check the current figures in KDP's pricing page or its own calculator before you set a price. Remember the 70% rule for the ebook: it must be priced below the print edition, so set both prices together.",
      { heading: "KDP Select and Kindle Unlimited" },
      "Enrolling an ebook in KDP Select makes it exclusive to Amazon for the enrolment period, which means you cannot sell the digital edition on Apple Books, Kobo, Gumroad or your own site at the same time. In exchange, the book joins Kindle Unlimited, where you are paid for pages read from a shared fund, and you gain access to promotional tools such as limited-time discounts and free days.",
      "Whether that is worth it depends on your genre and your plans. Fiction in popular genres often does well in Kindle Unlimited. A practical guide you also want to sell directly, or a lead magnet you give away, usually does not fit exclusivity. You can decide for each book and each enrolment period.",
      { heading: "A simple way to set your first price" },
      "Start inside the 70% window. Look at five to ten successful books in your exact category and note their prices. Pick a price in the same range that reflects your book's length and depth. Run the numbers for both the ebook and the paperback. Then leave it alone long enough to learn something before you change it.",
      "Prices are easy to change on KDP, so you are not locked in. What matters is that each change is a deliberate test, not a reaction to a slow week.",
      "The royalty calculator on this site takes your list price and file size and shows what you keep on each plan. It takes thirty seconds and is worth running before you publish.",
    ],
    related: [
      { label: "KDP royalty calculator", href: "/tools/kdp-royalty-calculator" },
      { label: "Word count to pages converter", href: "/tools/word-count-to-pages" },
      { label: "How-to guide ebooks for Amazon KDP", href: "/ebook-types/how-to-guide" },
    ],
  },
];
