/**
 * Pagination of a chapter's markdown into pages.
 *
 * Two halves, deliberately separated so the PDF export can reuse the first
 * with a different measurer:
 *
 * 1. `splitBlocks(markdown)` — pure. Cuts markdown into blocks that may not
 *    be divided across pages: paragraphs, headings, list items, one table,
 *    one blockquote, one code fence, one rule. No DOM, no React.
 *
 * 2. `packPages(measured, capacities)` — pure. Given the vertical extent of
 *    every block as laid out in one continuous column (the caller measures
 *    that, in the browser or elsewhere), decides where the pages break:
 *    always between blocks, a heading never orphaned at the foot of a page,
 *    a block taller than a page set alone on its own page.
 *
 * `splitOversize(block)` breaks a table or a code fence that cannot fit one
 * page into smaller blocks (rows, lines). `splitParagraph(block)` does the
 * same for a paragraph, between sentences: the pages clip whatever runs
 * past their foot, so a paragraph left whole there would lose its last
 * lines. `joinPieces` glues back the pieces that land on the same page.
 * Paragraphs are cut with the same markdown parser the pages render with,
 * so no piece reads differently from the text it came from.
 *
 * Determinism: the same markdown, the same measurements and the same
 * capacities always give the same pages. There is no randomness and no
 * dependence on time.
 */

import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { Paragraph, PhrasingContent, Root } from "mdast";

export type BlockKind =
  | "p"
  | "h"
  | "li"
  | "quote"
  | "table"
  | "code"
  | "hr";

export type Block = {
  kind: BlockKind;
  /** The markdown of this block alone, renderable on its own. */
  markdown: string;
  /** Headings: 1–6. */
  level?: number;
  /** List items: ordered lists carry the number this item renders with. */
  ordered?: boolean;
  start?: number;
  /**
   * Paragraph pieces (see `splitParagraph`): this piece carries on the
   * paragraph of the block just before it, so it takes no indent and no
   * gap, and it is glued back to that block when both share a page.
   */
  continued?: boolean;
  /**
   * A continued piece cut inside emphasis: the markers (`*`, `**`, `_`,
   * `~~`…, outermost first) it opens with, which the piece before it closes
   * with, so each page keeps the formatting. `joinPieces` takes them off
   * again when both pieces share a page.
   */
  carry?: string[];
};

const FENCE = /^(```|~~~)/;
const HEADING = /^(#{1,6})\s+\S/;
const HR = /^(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BULLET = /^([-*+])\s+(.*)$/;
const NUMBERED = /^(\d{1,9})[.)]\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const QUOTE = /^>\s?/;
const CONTINUATION = /^(?: {2,}|\t)\S/;

function isBlank(line: string) {
  return line.trim() === "";
}

/**
 * Cuts markdown into blocks that must each stay whole on a page.
 * Blank lines separate blocks; list items are blocks of their own so a long
 * list can flow across pages; a table, a blockquote and a fenced code block
 * each stay together (see `splitOversize` when they cannot fit at all).
 */
export function splitBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isBlank(line)) {
      i += 1;
      continue;
    }

    // Fenced code: everything up to the closing fence, whatever it contains.
    if (FENCE.test(line)) {
      const fence = line.match(FENCE)![1];
      let j = i + 1;
      while (j < lines.length && !lines[j].startsWith(fence)) j += 1;
      blocks.push({ kind: "code", markdown: lines.slice(i, Math.min(j + 1, lines.length)).join("\n") });
      i = j + 1;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ kind: "hr", markdown: line.trim() });
      i += 1;
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      blocks.push({ kind: "h", level: heading[1].length, markdown: line.trim() });
      i += 1;
      continue;
    }

    // Table: a header row, its rule, then rows until a blank line.
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      let j = i + 2;
      while (j < lines.length && !isBlank(lines[j]) && lines[j].includes("|")) j += 1;
      blocks.push({ kind: "table", markdown: lines.slice(i, j).join("\n") });
      i = j;
      continue;
    }

    if (QUOTE.test(line)) {
      let j = i;
      while (j < lines.length && !isBlank(lines[j]) && QUOTE.test(lines[j])) j += 1;
      blocks.push({ kind: "quote", markdown: lines.slice(i, j).join("\n") });
      i = j;
      continue;
    }

    const bullet = line.match(BULLET);
    const numbered = line.match(NUMBERED);
    if (bullet || numbered) {
      // One list: consecutive items, each with its indented continuation
      // lines. Blank lines inside a list are tolerated only between items.
      const ordered = Boolean(numbered);
      let number = numbered ? Number(numbered[1]) : 0;
      let j = i;
      while (j < lines.length) {
        const head = lines[j];
        const item = ordered ? head.match(NUMBERED) : head.match(BULLET);
        if (!item) break;
        let k = j + 1;
        while (k < lines.length && (CONTINUATION.test(lines[k]) || (isBlank(lines[k]) && k + 1 < lines.length && CONTINUATION.test(lines[k + 1])))) k += 1;
        const body = lines.slice(j, k).join("\n").replace(/\n+$/, "");
        blocks.push(
          ordered
            ? { kind: "li", ordered: true, start: number, markdown: body.replace(NUMBERED, `${number}. $2`) }
            : { kind: "li", ordered: false, markdown: body },
        );
        number += 1;
        j = k;
        // A single blank line between two items keeps the list going.
        if (j < lines.length && isBlank(lines[j]) && j + 1 < lines.length) {
          const next = ordered ? NUMBERED.test(lines[j + 1]) : BULLET.test(lines[j + 1]);
          if (next) j += 1;
        }
      }
      i = j;
      continue;
    }

    // Paragraph: consecutive non-blank lines that start nothing else.
    let j = i + 1;
    while (
      j < lines.length &&
      !isBlank(lines[j]) &&
      !HEADING.test(lines[j]) &&
      !FENCE.test(lines[j]) &&
      !HR.test(lines[j]) &&
      !QUOTE.test(lines[j]) &&
      !BULLET.test(lines[j]) &&
      !NUMBERED.test(lines[j]) &&
      !(TABLE_ROW.test(lines[j]) && j + 1 < lines.length && TABLE_RULE.test(lines[j + 1]))
    ) {
      j += 1;
    }
    blocks.push({ kind: "p", markdown: lines.slice(i, j).join("\n").trim() });
    i = j;
  }

  return blocks;
}

/**
 * Breaks a block that cannot fit on one page into smaller blocks. A table
 * splits into runs of rows, each under the same header; a code fence into
 * runs of lines. Anything else comes back unchanged (paragraphs have their
 * own cutter, `splitParagraph`).
 */
export function splitOversize(block: Block, rowsPerPiece = 8): Block[] {
  if (block.kind === "table") {
    const lines = block.markdown.split("\n");
    // A single row cannot be split further; the page will clip it.
    if (lines.length <= 3 || lines.length <= 2 + rowsPerPiece) return [block];
    const header = lines.slice(0, 2);
    const rows = lines.slice(2);
    const pieces: Block[] = [];
    for (let i = 0; i < rows.length; i += rowsPerPiece) {
      pieces.push({ kind: "table", markdown: [...header, ...rows.slice(i, i + rowsPerPiece)].join("\n") });
    }
    return pieces;
  }
  if (block.kind === "code") {
    const lines = block.markdown.split("\n");
    if (lines.length <= 2 + rowsPerPiece * 2) return [block];
    const open = lines[0];
    const close = lines[lines.length - 1];
    const body = lines.slice(1, -1);
    const pieces: Block[] = [];
    for (let i = 0; i < body.length; i += rowsPerPiece * 2) {
      pieces.push({ kind: "code", markdown: [open, ...body.slice(i, i + rowsPerPiece * 2), close].join("\n") });
    }
    return pieces;
  }
  return [block];
}

/** A place a paragraph may be cut: the whitespace run from `at` to `end`. */
type Cut = {
  at: number;
  end: number;
  sentence: boolean;
  /** The emphasis open across this whitespace, outermost first (see `Block.carry`). */
  carry: string[];
};

const SENTENCE_END = /[.!?…][*_~"'”’)\]]*$/;
/* "Dr. Smith" is not two sentences. */
const ABBREVIATION = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|e\.g|i\.e|No)\.$/i;
const SENTENCE_START = /^[*_~"'“‘(]*[\p{Lu}\d]/u;
/* A piece that starts a page is rendered on its own, so it must not open
   the way a list item, a heading, a quote, a code fence or raw HTML does:
   "1984. That was the year" would come out as a list numbered from 1984,
   "- and then" as a bullet. */
const BLOCK_START = /^(?:[-+*](?:\s|$)|\d{1,9}[.)](?:\s|$)|#{1,6}(?:\s|$)|>|`{3}|~{3}|<[A-Za-z/!?])/;
/* How emphasis may be written: `*`, `**`, `_`, `__`, `~`, `~~`. */
const MARKER = /^(?:\*{1,2}|_{1,2}|~{1,2})$/;

/* The parser the pages render with (react-markdown with remark-gfm), so a
   cut is judged on the markup exactly as the page will read it: a lone `~`
   ("~10 minutes") or a stray `*` is plain text there, so it is plain text
   here, and it no longer stops every cut after it. */
const parser = unified().use(remarkParse).use(remarkGfm);

function parseParagraph(markdown: string): Paragraph | null {
  const root = parser.parse(markdown) as Root;
  const only = root.children.length === 1 ? root.children[0] : null;
  return only?.type === "paragraph" ? only : null;
}

const opening = (carry: string[] = []) => carry.join("");
const closing = (carry: string[] = []) => [...carry].reverse().join("");

type Inline = { type: string; value?: string; alt?: string | null; children?: Inline[] };
const FLAG: Record<string, string> = {
  emphasis: "e",
  strong: "s",
  delete: "d",
  link: "l",
  linkReference: "l",
  inlineCode: "c",
};

/**
 * What a paragraph reads: every character with the formatting it wears,
 * every run of space as one. Two texts of the same shape look the same on
 * the page. Null when the markdown does not render as one paragraph.
 */
function shape(markdown: string): string | null {
  const paragraph = parseParagraph(markdown);
  if (!paragraph) return null;
  let out = "";
  const walk = (node: Inline, flags: string) => {
    const own = FLAG[node.type] ? [...flags, FLAG[node.type]].sort().join("") : flags;
    if (node.children) {
      for (const child of node.children) walk(child, own);
      return;
    }
    const value = node.type === "break" ? " " : (node.value ?? node.alt ?? "");
    for (const ch of value) out += /\s/.test(ch) ? " " : `${ch}\u0001${own}\u0002`;
  };
  for (const child of paragraph.children as Inline[]) walk(child, "");
  return out.replace(/ +/g, " ").trim();
}

/**
 * The stretches of plain text in a paragraph, each with the emphasis
 * markers around it, outermost first. Only there may a paragraph be cut:
 * never inside a link, a code span, an image or raw HTML, nor at a hard
 * line break (a break of its own, not text).
 */
function textRuns(markdown: string, paragraph: Paragraph) {
  const runs: { from: number; to: number; carry: string[] }[] = [];
  const walk = (nodes: PhrasingContent[], carry: string[]) => {
    for (const node of nodes) {
      const from = node.position?.start.offset;
      const to = node.position?.end.offset;
      if (from == null || to == null) continue;
      if (node.type === "text") {
        runs.push({ from, to, carry });
      } else if (node.type === "emphasis" || node.type === "strong" || node.type === "delete") {
        /* The marker as written: what opens the node, up to its first child. */
        const inner = node.children[0]?.position?.start.offset;
        const marker = inner == null ? "" : markdown.slice(from, inner);
        if (MARKER.test(marker)) walk(node.children, [...carry, marker]);
      }
    }
  };
  walk(paragraph.children, []);
  return runs;
}

/**
 * Every whitespace run of a paragraph's markdown where the text can be
 * cut: inside plain text, possibly inside emphasis (which the cut then
 * closes and reopens), never where the next piece would open as a block of
 * another kind.
 */
function paragraphCuts(text: string): Cut[] {
  const paragraph = parseParagraph(text);
  if (!paragraph) return [];
  const runs = textRuns(text, paragraph);
  const cuts: Cut[] = [];
  let r = 0;
  let i = 0;
  while (i < text.length) {
    if (!/\s/.test(text[i])) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < text.length && /\s/.test(text[j])) j += 1;
    while (r < runs.length && runs[r].to < j) r += 1;
    const run = runs[r];
    if (run && run.from <= i && i > 0 && j < text.length) {
      const head = text.slice(j, j + 12);
      if (!BLOCK_START.test(opening(run.carry) + head)) {
        const tail = text.slice(Math.max(0, i - 8), i);
        cuts.push({
          at: i,
          end: j,
          carry: run.carry,
          sentence: SENTENCE_END.test(tail) && !ABBREVIATION.test(tail) && SENTENCE_START.test(head),
        });
      }
    }
    i = j;
  }
  return cuts;
}

/** The cuts nearest the points that divide the text into `pieces` equal runs. */
function chooseCuts(candidates: Cut[], length: number, pieces: number): Cut[] {
  const chosen: Cut[] = [];
  let next = 0;
  for (let k = 1; k < pieces && next < candidates.length; k += 1) {
    const goal = (length * k) / pieces;
    let best = next;
    while (best + 1 < candidates.length && Math.abs(candidates[best + 1].at - goal) <= Math.abs(candidates[best].at - goal)) {
      best += 1;
    }
    chosen.push(candidates[best]);
    next = best + 1;
  }
  return chosen;
}

/**
 * Cuts a paragraph into about `pieces` runs of roughly equal length, so the
 * packer can carry it over a page break instead of letting the page clip
 * it. Cuts fall between sentences, so a page that ends mid-paragraph ends
 * on a full stop; a single sentence too long for a page is cut between
 * words. A cut inside emphasis (a letter set wholly in italics) closes it
 * at the end of one piece and opens it again at the start of the next
 * (`carry`), so each page keeps the formatting.
 *
 * Each cut is checked by parsing both sides, then each piece: every piece
 * must render as one paragraph that reads, letter for letter and style for
 * style, as that stretch of the original did. A cut that fails is dropped
 * and the choice made again.
 *
 * Every piece after the first is `continued`. Returns the block unchanged
 * when it is not a paragraph or has nowhere to be cut.
 */
export function splitParagraph(block: Block, pieces: number): Block[] {
  if (block.kind !== "p" || pieces < 2) return [block];
  const text = block.markdown;
  const whole = shape(text);
  if (whole == null) return [block];
  const all = paragraphCuts(text);

  /* Where a sound cut falls in `whole`; null for a cut that changes what
     either side reads. */
  const places = new Map<Cut, number | null>();
  const place = (cut: Cut): number | null => {
    if (!places.has(cut)) {
      const left = shape(text.slice(0, cut.at) + closing(cut.carry));
      const right = shape(opening(cut.carry) + text.slice(cut.end));
      places.set(cut, left != null && right != null && `${left} ${right}` === whole ? left.length : null);
    }
    return places.get(cut) ?? null;
  };

  const dropped = new Set<Cut>();
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const open = all.filter((cut) => !dropped.has(cut));
    const sentences = open.filter((cut) => cut.sentence);
    const chosen = chooseCuts(sentences.length > 0 ? sentences : open, text.length, pieces);
    if (chosen.length === 0) return [block];
    const unsound = chosen.find((cut) => place(cut) == null);
    if (unsound) {
      dropped.add(unsound);
      continue;
    }

    const out: Block[] = [];
    let failed: Cut | null = null;
    for (let k = 0; k <= chosen.length; k += 1) {
      const before: Cut | undefined = chosen[k - 1];
      const after: Cut | undefined = chosen[k];
      const body = text.slice(before ? before.end : 0, after ? after.at : text.length).trim();
      const markdown = (before ? opening(before.carry) : "") + body + (after ? closing(after.carry) : "");
      const expected = whole.slice(before ? place(before)! + 1 : 0, after ? place(after)! : whole.length);
      if (shape(markdown) !== expected) {
        failed = after ?? before!;
        break;
      }
      const piece: Block = { kind: "p", markdown };
      const continued = before ? true : block.continued;
      const carry = before ? before.carry : block.carry;
      if (continued) piece.continued = true;
      if (carry?.length) piece.carry = carry;
      out.push(piece);
    }
    if (failed) {
      dropped.add(failed);
      continue;
    }
    return out;
  }
  return [block];
}

/**
 * Glues back the paragraph pieces that ended up on the same page, so they
 * read as one paragraph there: same words, one flow, never more lines than
 * the pieces measured apart. The emphasis a cut closed and reopened comes
 * off again, so the glued text is the paragraph as written.
 */
export function joinPieces(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    const previous = out[out.length - 1];
    if (block.continued && previous?.kind === "p") {
      const open = opening(block.carry);
      const close = closing(block.carry);
      const markdown =
        open && previous.markdown.endsWith(close) && block.markdown.startsWith(open)
          ? `${previous.markdown.slice(0, previous.markdown.length - close.length)} ${block.markdown.slice(open.length)}`
          : `${previous.markdown} ${block.markdown}`;
      out[out.length - 1] = { ...previous, markdown };
    } else {
      out.push(block);
    }
  }
  return out;
}

/** A block as laid out in one continuous column: where it starts and ends. */
export type MeasuredBlock = {
  kind: BlockKind;
  /** Distance from the column's top to the block's top edge (its own top margin excluded). */
  top: number;
  /** Distance from the column's top to the block's bottom edge. */
  bottom: number;
};

export type PageCapacities = {
  /** Room for blocks on the chapter's first page, under its opener. */
  first: number;
  /** Room for blocks on every following page, under the running head. */
  rest: number;
};

/**
 * Decides the page breaks: an array of [firstBlock, lastBlock] index pairs,
 * one per page, covering every block in order.
 *
 * A page starts at a block's top edge (its own top margin is dropped, as the
 * page renderer does with `first-child`). A block fits if its bottom edge
 * is within the page's capacity from that origin. A heading that would end a
 * page is moved to the next one, unless it is the only block on the page.
 *
 * The chapter's first page may come back empty ([0, -1]): when the first
 * block still cannot fit under the opener once split, the opener keeps that
 * page to itself and the block opens the next one, where a whole page of
 * room waits, rather than being clipped under the opener.
 */
export function packPages(measured: MeasuredBlock[], capacities: PageCapacities): [number, number][] {
  const pages: [number, number][] = [];
  if (measured.length === 0) return pages;

  let start = 0;
  while (start < measured.length) {
    const capacity = pages.length === 0 ? capacities.first : capacities.rest;
    const origin = measured[start].top;
    if (pages.length === 0 && measured[start].bottom - origin > capacity && capacities.rest > capacity) {
      pages.push([start, start - 1]);
      continue;
    }
    let end = start;
    while (end + 1 < measured.length && measured[end + 1].bottom - origin <= capacity) end += 1;
    // Past that, the first block always goes on, even if it overflows: never an empty page.
    if (measured[end].bottom - origin > capacity && end > start) end -= 1;
    // No heading stranded at the foot of a page.
    while (end > start && measured[end].kind === "h" && end + 1 < measured.length) end -= 1;
    pages.push([start, end]);
    start = end + 1;
  }
  return pages;
}

/**
 * Blocks the pages would clip, which `splitOversize` or `splitParagraph`
 * may help with: the first block when it is taller than the room under the
 * opener (it always lands there), any other block when it is taller than a
 * whole page.
 */
export function oversizeBlocks(measured: MeasuredBlock[], capacities: PageCapacities): number[] {
  const out: number[] = [];
  measured.forEach((block, index) => {
    const room = index === 0 ? capacities.first : capacities.rest;
    if (block.bottom - block.top > room) out.push(index);
  });
  return out;
}
