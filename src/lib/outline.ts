import { MAX_OUTLINE_CHAPTERS, getFormat, type BookOutline } from "@/lib/generation/prompts";

const MAX_TITLE_LENGTH = 300;
const MAX_SUMMARY_LENGTH = 2000;

/* Words only, lower case: "The Freelancer’s Quick Checklist." and "the
   freelancer's quick checklist" read as the same words. */
function comparable(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * The subtitle a book keeps: the one given, or "" when it only repeats the
 * title or a piece of it. A title with a colon is where this bit: "Your
 * First Invoice: The Freelancer’s Quick Checklist" was saved with "The
 * Freelancer’s Quick Checklist" for a subtitle, and printed twice.
 */
export function subtitleFor(title: string, subtitle: string): string {
  const kept = subtitle.trim();
  const said = comparable(kept);
  if (!said) return "";
  return ` ${comparable(title)} `.includes(` ${said} `) ? "" : kept;
}

/**
 * The most chapters a book of this format may have. A format is priced for
 * its own range ("5–7 chapters"), and every chapter is one paid OpenAI
 * call, so a lead magnet must not be written from a novel's outline at the
 * lead magnet's price. Coloring books count pages, which their own settings
 * bound, so they keep the global ceiling.
 */
export function maxChaptersForFormat(formatSlug: string): number {
  const format = getFormat(formatSlug);
  if (!format || format.slug === "coloring-book") return MAX_OUTLINE_CHAPTERS;
  const range = format.chapters.match(/(\d+)\s*[–-]\s*(\d+)/);
  const ceiling = range ? Number(range[2]) : MAX_OUTLINE_CHAPTERS;
  return Math.min(Math.max(ceiling, 1), MAX_OUTLINE_CHAPTERS);
}

/**
 * The outline a client sends decides how many OpenAI calls the generate route
 * will later make, so it is a bill, not just display data. Anything that is not
 * a well-formed outline within bounds is refused rather than trimmed, so a
 * caller never quietly gets a different book than the one it asked for.
 * With `formatSlug`, the chapter count is also held to that format's range.
 */
export function parseOutline(
  value: unknown,
  formatSlug?: string,
): BookOutline | null | "invalid" {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return "invalid";

  const raw = value as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const subtitle = typeof raw.subtitle === "string" ? raw.subtitle.trim() : "";

  if (!title || title.length > MAX_TITLE_LENGTH) return "invalid";
  if (subtitle.length > MAX_TITLE_LENGTH) return "invalid";
  if (!Array.isArray(raw.chapters)) return "invalid";
  const maxChapters = formatSlug ? maxChaptersForFormat(formatSlug) : MAX_OUTLINE_CHAPTERS;
  if (raw.chapters.length < 1 || raw.chapters.length > maxChapters) {
    return "invalid";
  }

  const chapters: BookOutline["chapters"] = [];
  for (const entry of raw.chapters) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return "invalid";
    }
    const chapter = entry as Record<string, unknown>;
    const chapterTitle =
      typeof chapter.title === "string" ? chapter.title.trim() : "";
    const summary =
      typeof chapter.summary === "string" ? chapter.summary.trim() : "";

    if (!chapterTitle || chapterTitle.length > MAX_TITLE_LENGTH) {
      return "invalid";
    }
    if (summary.length > MAX_SUMMARY_LENGTH) return "invalid";

    chapters.push({ title: chapterTitle, summary });
  }

  return { title, subtitle: subtitleFor(title, subtitle), chapters };
}
