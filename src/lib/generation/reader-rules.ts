import "server-only";

/**
 * The book speaks to its reader only (docs/book-quality/correctif-trous-a-remplir.md,
 * 16 December 2026): books printed fields to fill in ("[LINK]", "[CODE]")
 * and instructions to their author. These rules go at the end of every
 * system prompt of every format that writes text (titles, outline,
 * chapters, paragraph rewrites); the coloring book, whose prompts describe
 * drawings, does without. The check that goes with them is
 * src/lib/sectors/shared/checks.ts.
 */
export const READER_RULES = `The reader (these rules override everything else):
The book speaks only to its reader. Never address the author, never explain how the book or the lead magnet should be written, never give instructions such as "replace", "customize" or "insert your link".
Never write placeholders or fields to fill in: no [brackets], no {braces}, no "XXX", no "Your Name", no "[LINK]". If a detail is unknown (a link, a price, a name, a date), leave it out and write the sentence without it.
Never write discount codes, deadlines, countdowns or "limited spots". The book's closing invitation to the author's offer is a separate page handled by the product; chapters never write one.
When the reader is asked to fill something in, use answer lines made of underscores ("______________________________"), never brackets.`;

/* The coloring book writes no text for a reader. */
const NO_TEXT = new Set(["coloring-book"]);

/** A system prompt with the reader rules at its end, for a format that writes text. */
export function withReaderRules(system: string, formatSlug: string): string {
  return NO_TEXT.has(formatSlug) ? system : `${system}\n\n${READER_RULES}`;
}
