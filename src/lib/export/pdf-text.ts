import "server-only";
import type { PDFFont } from "pdf-lib";

/**
 * Text a standard PDF font can actually set.
 *
 * The covers and the coloring pages are typeset with the PDF's built-in
 * Helvetica, which only knows the WinAnsi character set (Western European).
 * pdf-lib throws on anything else, so a title like "Łukasz", "Nguyễn",
 * "Mindset → Money" or one with an emoji used to fail the whole pack, every
 * time. Each character the font cannot set is replaced by its nearest plain
 * form (Ł → L, ễ → e, → → ->) or, failing that, left out. The cover picture
 * itself still carries the real title; this only touches the type pdf-lib
 * draws (back cover, spine, coloring title page).
 *
 * The print files sent to a printer use an embedded font instead (DM Sans,
 * see fonts.ts). pdf-lib does not throw there: it would print an empty box
 * for a missing glyph. The same filter applies, against that font's own
 * character set, so the printed book never shows one.
 */

/* Letters and signs whose plain form Unicode decomposition does not give. */
const NEAREST: Record<string, string> = {
  Ł: "L",
  ł: "l",
  Đ: "D",
  đ: "d",
  Ħ: "H",
  ħ: "h",
  ı: "i",
  Ŀ: "L",
  ŀ: "l",
  Ŧ: "T",
  ŧ: "t",
  Ŋ: "N",
  ŋ: "n",
  ĸ: "k",
  "→": "->",
  "←": "<-",
  "↔": "<->",
  "⇒": "=>",
  "⇐": "<=",
  "≤": "<=",
  "≥": ">=",
  "≠": "!=",
  "≈": "~",
  "−": "-",
  "‐": "-",
  "‑": "-",
  "‒": "–",
  "―": "—",
  "★": "*",
  "☆": "*",
  "′": "'",
  "″": '"',
};

const COMBINING = /[̀-ͯ]/g;

const charsets = new WeakMap<PDFFont, Set<number>>();

function charsetOf(font: PDFFont): Set<number> {
  let set = charsets.get(font);
  if (!set) {
    set = new Set(font.getCharacterSet());
    charsets.set(font, set);
  }
  return set;
}

/** `text` with every character `font` cannot encode replaced or dropped. */
export function pdfSafeText(text: string, font: PDFFont): string {
  const charset = charsetOf(font);
  const canSet = (value: string) => Array.from(value).every((ch) => charset.has(ch.codePointAt(0)!));
  let out = "";
  let dropped = false;
  for (const ch of text) {
    if (charset.has(ch.codePointAt(0)!)) {
      out += ch;
    } else if (/\s/.test(ch)) {
      out += " ";
    } else if (NEAREST[ch] && canSet(NEAREST[ch])) {
      out += NEAREST[ch];
    } else {
      // Ş → S, ř → r, ễ → e, ﬁ → fi: the decomposed letters without their marks.
      const plain = ch.normalize("NFKD").replace(COMBINING, "");
      if (plain !== ch && plain && canSet(plain)) out += plain;
      else dropped = true;
    }
  }
  out = out.replace(/\s+/g, " ");
  // "Money ✨: The" lost its sparkle; do not leave "Money : The".
  if (dropped) out = out.replace(/ ([,.;:!?])/g, "$1");
  return out.trim();
}
