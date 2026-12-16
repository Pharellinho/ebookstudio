/**
 * The check every sector shares (docs/book-quality/correctif-trous-a-remplir.md):
 * a chapter must not print fields to fill in ("[LINK]", "{name}"), speak to
 * the author instead of the reader ("Replace every bracketed field"), or
 * sell with codes and deadlines. Run after a chapter is written, before it
 * is saved (src/lib/generation/run.ts), and by the studio, which marks a
 * chapter that still fails it.
 *
 * Pure, free (no model call) and safe in the browser. It errs on the side
 * of silence: a phrase that could belong to an honest book ("replace every
 * filter", "insert your key") is only caught in the shape the bad drafts
 * use, and the phrases about readers and ebooks are left alone when the
 * book is about writing them.
 */

export type PlaceholderKind = "brackets" | "braces" | "filler" | "author" | "offer";

export type PlaceholderProblem = {
  kind: PlaceholderKind;
  /** Line of the chapter's markdown, from 1. */
  line: number;
  /** What was found, as written. */
  text: string;
};

export type PlaceholderOptions = {
  /** The book's idea and title: phrases about lead magnets, ebooks or
      readers are expected when the book is about them. */
  subject?: string;
};

/* Always a field to fill in. "Your Name" only with its capitals: "your
   name" is ordinary English. */
const FILLER = /\bX{3,}\b|\b(?:Your (?:Name|Company|Business Name|Website|Link|Email|Offer)|Insert (?:Name|Link|Date|Here)|Lorem ipsum)\b/g;

/* Words to the author, in the shapes the bad drafts take. */
const AUTHOR = [
  /\breplace (?:every|each|all|the|any) (?:bracketed|placeholder|field|blank)/gi,
  /\binsert your (?:link|url|name|offer|code|website|e-?mail|booking|calendar|discount|call to action|cta)\b/gi,
  /\bcustomi[sz]e (?:this|the) (?:page|section|template|text|chapter|invitation|message|lead magnet|ebook)\b/gi,
  /\bkeep the invitation (?:specific|short|clear)?\s*(?:and )?editable\b/gi,
  /\bremplacez (?:chaque|tous les|toutes les|les) (?:champs?|crochets|éléments? entre crochets|zones? à compléter)/gi,
  /\binsérez votre (?:lien|url|nom|offre|code|site|adresse)\b/gi,
  /\bpersonnalisez (?:ce|cette) (?:page|section|modèle|texte|chapitre|invitation)\b/gi,
  /\breemplaza (?:cada|todos los|todas las|los|las) (?:campos?|corchetes|espacios)/gi,
  /\binserta tu (?:enlace|url|nombre|oferta|código|sitio)\b/gi,
  /\bpersonaliza (?:esta|este) (?:página|sección|plantilla|texto|capítulo|invitación)\b/gi,
];

/* Words to the author that an honest book may use when it is about the
   very thing they name: a guide to lead magnets says "your lead magnet". */
const AUTHOR_UNLESS_SUBJECT: { pattern: RegExp; subject: RegExp }[] = [
  {
    pattern: /\b(?:your|votre|tu) lead magnet\b/gi,
    subject: /lead magnet|opt-?in|freebie|list building|email list/i,
  },
  {
    pattern: /\byour (?:e-?book|book) should\b|\bvotre (?:e-?book|livre) doit\b|\btu (?:e-?book|libro) debe\b/gi,
    subject: /\b(?:e-?books?|books?|livres?|libros?|kdp|publish\w*|publi\w*|writ\w*|écri\w*|escrib\w*|author\w*|auteur\w*|autor\w*)\b/i,
  },
  {
    pattern: /\byour readers will\b|\bvos lecteurs (?:vont|pourront)\b|\btus lectores (?:van|podrán)\b/gi,
    subject:
      /\b(?:readers?|lecteurs?|lectores?|audiences?|newsletters?|blogs?\w*|subscribers?|e-?books?|books?|livres?|libros?|kdp|writ\w*|écri\w*|escrib\w*|authors?|auteurs?|autores?|content|contenu|contenido)\b/i,
  },
];

/* Selling with a code or a clock. "Use code" only before a code or a
   field: "use code blocks" is a programming book. */
const OFFER = [
  /\b[Uu]se (?:the )?(?:promo |discount |coupon )?code\b[\s*_"“'`]*(?:[A-Z0-9]{3,}\b|\[)/g,
  /\b[Uu]tilisez le code\b[\s*_"“'`]*(?:[A-Z0-9]{3,}\b|\[)/g,
  /\b[Uu]sa el código\b[\s*_"“'`]*(?:[A-Z0-9]{3,}\b|\[)/g,
  /\bonly \d+ (?:spots?|places?|seats?) (?:left|remaining)\b/gi,
  /\blimited (?:spots|seats|places)\b|\bplaces limitées\b|\bplazas limitadas\b/gi,
  /\b(?:offer|deal|discount|price|sale) (?:ends|expires)\b|\b(?:offre|promotion) (?:se termine|expire)\b|\b(?:oferta|promoción) (?:termina|vence)\b/gi,
];

/* A bracket pair that is markdown, not a field: a task box ("[ ]",
   "[x]"), a numbered reference or a scale ("[1]", "[^2]"). Links are told
   by what follows the bracket. */
function bracketIsMarkdown(inner: string): boolean {
  return /^\s?$|^[xX]$/.test(inner) || /^\^?\d+(?:\s*[,–-]\s*\d+)*$/.test(inner.trim());
}

export function findPlaceholders(markdown: string, options: PlaceholderOptions = {}): PlaceholderProblem[] {
  const problems: PlaceholderProblem[] = [];
  const seen = new Set<string>();
  const add = (kind: PlaceholderKind, line: number, text: string) => {
    const key = `${kind}:${line}:${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ kind, line, text: text.trim() });
  };
  const subject = options.subject ?? "";
  let fenced = false;

  markdown
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .forEach((raw, index) => {
      const line = index + 1;
      if (/^\s*(```|~~~)/.test(raw)) {
        fenced = !fenced;
        return;
      }
      // Code is quoted, not addressed to anyone; a link definition is markdown.
      if (fenced || /^\s*\[[^\]]+\]:\s*\S/.test(raw)) return;
      const text = raw.replace(/`[^`]*`/g, (code) => " ".repeat(code.length));

      for (const match of text.matchAll(/\[([^[\]\n]*)\]/g)) {
        const start = match.index ?? 0;
        const next = text[start + match[0].length] ?? "";
        // A link: "[text](url)", "[text][ref]" and its "[ref]" half.
        if (next === "(" || next === "[" || text[start - 1] === "]") continue;
        if (bracketIsMarkdown(match[1])) continue;
        add("brackets", line, match[0]);
      }
      for (const match of text.matchAll(/\{[^{}\n]*\}/g)) add("braces", line, match[0]);
      for (const match of text.matchAll(FILLER)) add("filler", line, match[0]);
      for (const pattern of AUTHOR) for (const match of text.matchAll(pattern)) add("author", line, match[0]);
      for (const { pattern, subject: about } of AUTHOR_UNLESS_SUBJECT) {
        if (about.test(subject)) continue;
        for (const match of text.matchAll(pattern)) add("author", line, match[0]);
      }
      for (const pattern of OFFER) for (const match of text.matchAll(pattern)) add("offer", line, match[0]);
    });

  return problems.sort((a, b) => a.line - b.line);
}

/** A short account of the problems, for a log line or the studio. */
export function describePlaceholders(problems: PlaceholderProblem[], max = 4): string {
  const shown = problems.slice(0, max).map((problem) => problem.text);
  const more = problems.length > max ? ` and ${problems.length - max} more` : "";
  return `${shown.join(", ")}${more}`;
}
