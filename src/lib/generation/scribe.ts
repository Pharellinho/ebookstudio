import "server-only";
import { formats } from "@/lib/content";
import { getFormat, type BookOutline } from "@/lib/generation/prompts";
import { GENERATION_MODEL, getOpenAI, sampling, logUsage } from "@/lib/generation/openai";
import { subtitleFor } from "@/lib/outline";
import { withReaderRules } from "@/lib/generation/reader-rules";

const EBOOK_FORMATS = formats.filter((f) => f.slug !== "coloring-book");

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

export async function suggestFormat(idea: string): Promise<{
  formatSlug: string;
  formatName: string;
  reason: string;
  credits: number;
  chapters: string;
}> {
  const openai = getOpenAI();
  const catalog = EBOOK_FORMATS.map(
    (f) =>
      `${f.slug}: ${f.name} (${f.chapters} chapters, ${f.credits} credits) — ${f.summary}`,
  ).join("\n");

  const completion = await openai.chat.completions.create({
    model: GENERATION_MODEL,
    ...sampling(GENERATION_MODEL, 0.3),
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `You pick the best ebook format for a user's idea.
Return ONLY JSON: {"formatSlug":"...","reason":"one short sentence"}
Allowed formatSlug values:
${catalog}`,
      },
      { role: "user", content: idea },
    ],
  });

  logUsage("format-pick", GENERATION_MODEL, completion.usage);
  const raw = completion.choices[0]?.message?.content;
  if (!raw) throw new Error("Empty format suggestion");
  const parsed = extractJsonObject(raw) as {
    formatSlug?: string;
    reason?: string;
  };
  /* Scribe writes ebooks only: a coloring idea suggested back as the
     coloring format would dead-end at book creation. */
  const format =
    EBOOK_FORMATS.find((item) => item.slug === String(parsed.formatSlug ?? "")) ??
    getFormat("lead-magnet") ??
    EBOOK_FORMATS[0];

  return {
    formatSlug: format.slug,
    formatName: format.name,
    reason: String(parsed.reason ?? `This looks like a ${format.name}.`).trim(),
    credits: format.credits,
    chapters: format.chapters,
  };
}

/* Each option is a title and the subtitle printed under it, on the cover,
   the title page and in the studio: the line shown under a title on the
   create page is the book's subtitle, not a pitch. */
export async function suggestTitles(input: {
  idea: string;
  formatSlug: string;
}): Promise<{ titles: { title: string; subtitle: string }[] }> {
  const format = getFormat(input.formatSlug);
  if (!format) throw new Error("Unknown format");

  const openai = getOpenAI();
  const completion = await openai.chat.completions.create({
    model: GENERATION_MODEL,
    ...sampling(GENERATION_MODEL, 0.9),
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: withReaderRules(
          `You invent publishable ebook titles for a "${format.name}", each with the subtitle printed under it on the cover.
Return ONLY JSON:
{"titles":[{"title":"...","subtitle":"..."}]}
Exactly 3 options.
- title: punchy, benefit-led, at most 6 words, no colon. What would follow a colon goes in the subtitle.
- subtitle: at most 8 words, no full stop at the end. It says what the title does not: who the book is for, the promise or the how. It never repeats the title or any part of it.`,
          format.slug,
        ),
      },
      {
        role: "user",
        content: `Idea: ${input.idea}\nFormat: ${format.name}`,
      },
    ],
  });

  logUsage("titles", GENERATION_MODEL, completion.usage);
  const raw = completion.choices[0]?.message?.content;
  if (!raw) throw new Error("Empty titles");
  const parsed = extractJsonObject(raw) as {
    titles?: { title?: string; subtitle?: string }[];
  };
  const titles = (parsed.titles ?? [])
    .slice(0, 3)
    .map((item) => {
      const title = String(item.title ?? "").trim();
      return { title, subtitle: subtitleFor(title, String(item.subtitle ?? "")) };
    })
    .filter((item) => item.title);

  if (titles.length < 3) throw new Error("Need 3 titles");
  return { titles };
}

/* The outline of a book whose title and subtitle the author has already
   picked. Both are kept exactly as picked: the outline model is told to
   shorten a long title and move the rest into a subtitle, and keeping its
   subtitle next to the author's own title printed the part of the title
   after its colon a second time. */
export async function planOutline(input: {
  idea: string;
  formatSlug: string;
  title: string;
  subtitle: string;
}): Promise<BookOutline> {
  const format = getFormat(input.formatSlug);
  if (!format) throw new Error("Unknown format");

  const subtitle = subtitleFor(input.title, input.subtitle);
  const { generateOutline } = await import("@/lib/generation/run");
  const outline = await generateOutline({
    idea: `${input.idea}\nChosen title: ${input.title}${subtitle ? `\nChosen subtitle: ${subtitle}` : ""}`,
    formatSlug: input.formatSlug,
  });

  return {
    ...outline,
    title: input.title,
    subtitle,
  };
}

export { EBOOK_FORMATS };
