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
    /* Checked on 15 Dec 2026 against kdp.amazon.com/help: Content
       Guidelines G200672390 (AI-generated vs AI-assisted, disclosure on
       publish and on republish), Kindle Content Quality G200952510,
       Create a Book G202172740 (2 new titles per format per week, created
       and submitted counted separately, reset Sunday 00:00 UTC; the old
       "3 a day" rule is gone). Copyright: copyright.gov, Part 2 report
       (29 Jan 2025) and registration guidance (16 Mar 2023). */
    slug: "can-you-sell-ai-generated-books-on-amazon-kdp",
    title: "Can you sell AI-generated books on Amazon KDP? What the rules say",
    description:
      "Yes, if you follow the rules. What KDP means by AI-generated and AI-assisted, how to declare it, the weekly title limit, what gets books removed and who owns the text.",
    date: "2026-12-15",
    body: [
      "Yes. Amazon KDP accepts books written or illustrated with AI, and many are on sale today. What it does not accept is being kept in the dark, or books that disappoint the people who buy them. Most of the AI books that get blocked or removed break one of those two rules, not a rule against AI.",
      "This article goes through what KDP actually asks of you: the difference between AI-generated and AI-assisted content, when and how to declare it, the weekly limit on new titles, the content rules that catch AI books most often, and what copyright law says about who owns an AI-written text. KDP changes its rules from time to time, so check its help pages before you publish. This is a practical guide, not legal advice.",
      { heading: "The short answer: allowed, if you declare it" },
      "KDP's content guidelines have a section on artificial intelligence. It does not ban AI content. It asks you to tell KDP when a book contains AI-generated text, images or translations, and it leaves you responsible for making sure that content follows the same guidelines as any other book.",
      "So the question to ask is not whether you may use AI, but how you used it, and whether the result is a book a reader would be glad to have paid for.",
      { heading: "AI-generated or AI-assisted: which one is your book?" },
      "KDP draws a line between two cases, and only one of them has to be declared.",
      "AI-generated means an AI tool created the content itself: the text, the images or the translation. KDP is explicit that the content stays AI-generated even if you edited it heavily afterwards. Chapters drafted by an AI writer, a cover made with an image generator and interior illustrations from a prompt are all AI-generated.",
      "AI-assisted means you created the content yourself and used AI to improve it: to edit, refine, correct or check it. Using AI to brainstorm ideas also counts as assisted, as long as you then wrote the text or made the images yourself. A manuscript you wrote and ran through an AI proofreader is AI-assisted. KDP does not ask you to declare AI-assisted content.",
      "Many books mix both. If any part of the text, the cover or the interior art was created by an AI tool, treat the book as containing AI-generated content and declare it.",
      { heading: "How and when to declare it" },
      "KDP asks you to declare AI-generated content when you publish a new book, and again when you edit and republish an existing one.",
      "Answer it honestly, for the text and for the images separately. Two common mistakes are to forget the cover, which counts even when the text is entirely yours, and to think that rewriting an AI draft turns it into your own work in KDP's sense. It does not: by KDP's definition, an AI draft you rewrote is still AI-generated.",
      "Declaring AI content is not a penalty. It is a condition of selling with AI, and it costs you nothing to meet.",
      { heading: "The weekly limit on new titles" },
      "KDP limits how many new titles an account can start each week. Its help pages set two limits. You can create up to two new titles per format each week, and you can submit up to two new titles per format for publication each week. Each format counts on its own: eBook, paperback and hardcover. Both limits reset every Sunday at midnight UTC. Updates to books you have already submitted do not count.",
      "In practice, publishing one book as an eBook and a paperback the same week uses one slot in each format. The older rule of three titles a day that you may still read about online no longer applies.",
      "The limit closes the door on the strategy many AI publishers tried first: flooding the store with dozens of near-identical books in the hope that a few would sell. With two new titles per format a week, each book has to be worth its slot.",
      { heading: "What gets AI books blocked or removed" },
      "The rules that catch AI books are the general content rules that apply to every book. Three of them matter most.",
      "Misleading metadata. The title, cover and description must not misrepresent the book. A cover that promises a complete guide for a 15-page booklet, or a description that claims expertise the book does not have, is a common reason for removal.",
      "Disappointing content. KDP's guide to content quality lists what it considers disappointing to customers, and several items describe careless AI books well: content that is not significantly different from another book, text reused heavily within a book or across several books, books too short for what they promise, poor translations, books that are mostly promotion, and books that send the reader elsewhere for the real content.",
      "Infringing content. You are responsible for making sure your book does not infringe copyright, trademarks or other rights. KDP also refuses copyrighted content that is freely available on the web unless the copyright owner provides it. AI tools can reproduce brand names, characters or passages they were trained on, so check names and anything that sounds familiar.",
      "When a book breaks these rules, KDP can refuse it or remove it. Its terms also allow Amazon to suspend or close an account, and an account closed for breaking the guidelines can lose royalties that have not been paid yet. One careless book can cost more than its own sales.",
      { heading: "Who owns an AI-written book?" },
      "Publishing on KDP and owning the copyright are separate questions. In the United States, the Copyright Office has said that copyright protects human authorship. Material generated by AI from prompts alone is not protected. What a person adds is: your own writing, your substantial changes to the AI text, and the way you select and arrange the material. Its January 2025 report on copyrightability confirmed that position, and the courts have upheld the requirement of a human author. Other countries apply their own rules.",
      "This has a practical consequence. The more of the book that is yours, the more of it you can protect, and the harder it is for someone to copy it freely. Your experience, your examples, your structure and your rewrites are not only what make the book worth buying. They are also the parts that are legally yours.",
      { heading: "Using EbookStudio with KDP" },
      "EbookStudio writes the chapters and can create the cover and the illustrations, so a book made with it contains AI-generated content in KDP's sense, even after you edit it. Declare it when you publish. EbookStudio does not publish to KDP for you: you export the files and upload them yourself, so the declaration is your answer to give.",
      "The weekly limit and the quality rules point the same way as good publishing practice. Spend your time on one book at a time: an outline you would defend, chapters you have read and corrected, your own examples added, and a title and description that say exactly what the reader gets. That is also what turns an AI draft into a book that keeps selling, rather than one that is removed after the first complaints.",
      { heading: "A quick checklist" },
      "Before you click Publish, check that you have declared every part created by AI, cover and images included; that you have read the whole book and fixed what is wrong, repeated or thin; that the book is clearly different from what is already on sale; that the title, cover and description promise only what the book delivers; that no brand, character or passage belongs to someone else; and that the book carries enough of your own work to be yours.",
    ],
    related: [
      { label: "How to write an ebook with AI without it sounding like AI", href: "/blog/how-to-write-an-ebook-with-ai" },
      { label: "How to make a coloring book for Amazon KDP with AI", href: "/blog/how-to-make-a-coloring-book-for-kdp-with-ai" },
      { label: "The seven ebook formats", href: "/ebook-types" },
    ],
  },
  {
    /* KDP figures checked against kdp.amazon.com/help on 14 Dec 2026:
       24-page minimum, 300 DPI, 0.125 in bleed, spine text from 79 pages,
       max 4 blank pages in a row mid-book, coloring books "not generally
       low-content", AI-generated images must be declared. */
    slug: "how-to-make-a-coloring-book-for-kdp-with-ai",
    title: "How to make a coloring book for Amazon KDP with AI",
    description:
      "Choose a theme, generate clean line art with AI, build a print-ready interior and cover, and publish a coloring book on Amazon KDP, step by step.",
    date: "2026-12-14",
    body: [
      "A coloring book looks like the easiest thing to publish on Amazon KDP: no manuscript, no editing, just pictures. That is exactly why the category is crowded, and why so many AI-made coloring books go unnoticed. Drawing is no longer the hard part. Choosing the right theme, checking every page and getting the print files right is.",
      "This guide walks through the whole process, from the idea to the paperback listing: what to decide before you generate anything, how to get clean line art from AI, how to build the interior and the cover to KDP's specifications, and what KDP asks you to declare. KDP updates its rules from time to time, so check each figure against its help pages before you publish.",
      { heading: "Start with a theme and a reader, not with a prompt" },
      "A theme on its own is not enough. 'Animals' competes with thousands of books. 'Ocean animals for ages 4 to 6, with big shapes and thick lines' describes a book a parent can picture, and a book you can keep consistent from the first page to the last.",
      "Search Amazon for your theme and open the books that come up. Note their page counts, their prices and how detailed the drawings are. Then read the critical reviews. Coloring book buyers tend to complain about the same things: lines too thin, pictures repeated, drawings too busy for the age on the cover, ink showing through the page. Each complaint is a specification for your book.",
      "Decide the age band now, because it changes everything else. Young children need simple scenes, thick outlines and large areas to fill. Adults usually want finer lines and more detail. A book that mixes both pleases nobody.",
      { heading: "Decide the format before you draw" },
      "Most coloring books on KDP are paperbacks at 8.5 x 11 inches, a trim size KDP offers with black ink on white paper. Choose it first, because every page has to be produced at that size.",
      "Then plan the page count. KDP prints a paperback only from 24 pages, and it counts both sides of every sheet: one sheet is two pages. Many coloring books print each drawing on its own sheet with a blank back, so markers do not bleed through onto the next picture. That doubles the count: 12 drawings with blank backs already make 24 pages. KDP limits how many blank pages can follow each other in the middle of a book (four at most), and a single blank back stays well within that.",
      "Plan more pictures than you need. Some will not survive your review.",
      { heading: "Generate the line art with AI" },
      "Write every page as a short scene before you draw anything: 'a turtle swimming past a coral reef', 'two dolphins jumping over a wave'. A list of scenes lets you check the variety, avoid near-duplicates and order the book from simple pages to busier ones.",
      "If you use a general image tool, describe the style in the same words in every prompt: black and white line art, clean closed outlines, no shading, no gray, white background, no text. Keep the line thickness and the level of detail identical from page to page, or the book will look assembled from different sources.",
      "Then check every page the way a buyer would, ideally on paper. Look for outlines that do not close, so colour would leak out; gray areas or shading that will print as dark patches; details too small for the age band; stray letters or symbols, which image models still produce; and anatomy errors such as extra legs or fingers. Redraw any page that fails. Twenty good pages make a better book than forty uneven ones.",
      { heading: "Build a print-ready interior" },
      "The interior is a single PDF with one page for each page of the book, at the trim size you chose. For an 8.5 x 11 book without bleed, every page is exactly 8.5 x 11 inches.",
      "Keep the drawings away from the edges. If nothing touches the edge of the page, you do not need bleed. If a drawing runs off the page, KDP requires bleed on the whole interior: 0.125 inch added to the top, bottom and outside edge of every page, which turns an 8.5 x 11 page into 8.625 x 11.25 inches. For a coloring book, a white margin around each drawing is simpler, and easier to colour.",
      "KDP asks for images of at least 300 DPI. At 8.5 x 11 inches, a full-page picture therefore needs at least 2,550 x 3,300 pixels. Many AI tools produce smaller images, so generate at a higher resolution or upscale before placing them, and check that the lines stay sharp.",
      "Add a title page at the start and, if you like, a 'this book belongs to' page. Put the blank backs behind each drawing, then count the pages again: the total must be at least 24.",
      { heading: "Make the cover" },
      "A KDP paperback cover is one PDF holding the back cover, the spine and the front cover side by side, with 0.125 inch of bleed around it. Its exact width depends on the page count and the paper, because the spine gets wider with every sheet. KDP's cover calculator gives the exact size for your book: use it rather than guessing.",
      "KDP only allows text on the spine from 79 pages. Most coloring books are thinner than that, so leave the spine plain.",
      "On a search page full of similar books, the front cover does most of the selling. Show one of the best drawings from inside, coloured in, with a title that states the theme and the age band at a glance.",
      { heading: "Publish on KDP" },
      "Write the title, description and keywords with the words a buyer would type: the theme, the age band and 'coloring book'. Choose the categories that comparable books in your niche use.",
      "KDP has separate rules for low-content books such as journals and logbooks, but its help pages list coloring books as not generally low-content. In most cases you publish one as a normal paperback, with the free ISBN KDP offers or your own. KDP also notes that activity books such as coloring books can take a few weeks to review, so do not plan a launch for the day after you submit.",
      "KDP asks whether your book contains AI-generated content, and that includes images. Interior drawings and cover art made with AI must be declared, even if you edited them afterwards. Answer honestly: it is a requirement for every book that uses AI images.",
      "Set the price with the printing cost in mind. A paperback royalty on Amazon is a percentage of the list price minus the printing cost, and the printing cost depends on the page count and the ink. The percentage itself depends on the marketplace and the price you set, so check what you keep at a few prices on KDP's pricing page before choosing one.",
      "Before you make the book live, order a proof copy and colour a page or two with the pens your buyers will use. Thin lines, gray patches and bleed-through are much easier to spot on paper than on a screen.",
      { heading: "Doing it in EbookStudio" },
      "EbookStudio's coloring studio follows the same steps. You give it a theme, an age band and a line style. It plans every page as a scene you can edit before anything is drawn, then draws the pages as black-and-white outlines at 8.5 x 11 inches. You can redraw a page you do not like and add a blank page behind every picture. Once the book reaches 24 pages, the export includes the KDP interior PDF and a full cover PDF sized for your page count. The coloring studio is part of Pro.",
      "It does not replace the parts that make a coloring book worth buying: a theme people are looking for, a careful page-by-page review and an honest listing.",
      { heading: "A quick checklist" },
      "Before you publish, check that the book has one theme and one age band, both stated on the cover; that every page has closed outlines, no shading and no stray text; that the drawings are at 300 DPI or more and stay away from the page edges; that the interior has at least 24 pages, blank backs included; that the cover PDF was built for your exact page count; that the AI content is declared; and that you have coloured in a proof copy by hand.",
    ],
    related: [
      { label: "The AI coloring book generator", href: "/ebook-types/coloring-book" },
      { label: "Pricing your first KDP ebook", href: "/blog/pricing-your-first-kdp-ebook" },
      { label: "Pricing and credits", href: "/pricing" },
    ],
  },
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
