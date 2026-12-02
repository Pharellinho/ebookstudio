"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { BookDesign, BookTheme } from "@/lib/book-design";
import { cn } from "@/lib/cn";
import {
  joinPieces,
  oversizeBlocks,
  packPages,
  splitBlocks,
  splitOversize,
  splitParagraph,
  type Block,
  type MeasuredBlock,
  type PageCapacities,
} from "@/lib/paginate";
import { BookBlocks, Opener, RunningHead, bookVars } from "@/components/book/book-page";
import { ContentsBody, OPENER_GAP, SHEET, SHEET_CONTENT, useSheetBleed } from "@/components/book/book-sheets";

/**
 * From chapters to sheets.
 *
 * The pure half (`src/lib/paginate.ts`) cuts markdown into blocks and packs
 * measured blocks into pages. This file is the browser half: it renders the
 * blocks of every chapter once, invisibly, in a column exactly as wide as a
 * sheet's content, reads where each block starts and ends, and hands those
 * numbers to the packer. Measuring in the DOM is the only way to know how
 * tall a paragraph is in the real typeface at the real width; a PDF
 * exporter can feed the same packer with heights from its own layout engine.
 */

export type ChapterSource = { id: string; title: string; markdown: string };

export type SheetSpec =
  | { kind: "cover" }
  | { kind: "blank" }
  | { kind: "title" }
  /** Entries `from` to `to` (inclusive) of the table of contents. */
  | { kind: "contents"; from: number; to: number }
  | { kind: "chapter"; chapter: number; blocks: Block[]; folio: number }
  | { kind: "body"; chapter: number; blocks: Block[]; folio: number };

export type BookLayout = {
  sheets: SheetSpec[];
  /** Deck index of each chapter's first sheet. */
  chapterStart: number[];
  /** Folio printed on each chapter's first sheet, for the contents page. */
  chapterFolio: number[];
};

/** What the measurer reads for one chapter. */
export type ChapterMeasure = {
  /** Height of the opener, gap to the first block included. */
  opener: number;
  /** Height of the running head, its bottom margin included. */
  head: number;
  blocks: MeasuredBlock[];
};

/** What the measurer reads for the table of contents. */
export type ContentsMeasure = {
  /** Height above the first entry: the heading, its rule and the gap. */
  heading: number;
  /** Every entry, from the top of the contents column. */
  entries: MeasuredBlock[];
};

export function capacitiesFor(measure: ChapterMeasure): PageCapacities {
  return {
    first: Math.max(0, SHEET_CONTENT.height - measure.opener),
    rest: Math.max(0, SHEET_CONTENT.height - measure.head),
  };
}

/** Blocks for every chapter, from its markdown. Pure. */
export function chapterBlocks(chapters: ChapterSource[]): Block[][] {
  return chapters.map((chapter) => splitBlocks(chapter.markdown));
}

/* Paragraph pieces of about a third of the smaller page's room: small
   enough to fill most of the space under an opener, few enough to measure
   in one go. */
function paragraphPieces(height: number, capacities: PageCapacities): number {
  const piece = Math.max(48, Math.min(capacities.first, capacities.rest) / 3);
  return Math.min(64, Math.max(2, Math.ceil(height / piece)));
}

/**
 * Replaces blocks the pages would clip with smaller ones, when the kind
 * allows it: tables by rows, code by lines, paragraphs between sentences.
 * Returns null when nothing changed, so the caller knows whether a second
 * measurement is worth it.
 */
export function splitOversizeBlocks(
  blocksByChapter: Block[][],
  measures: ChapterMeasure[],
  rowsPerPiece = 8,
): Block[][] | null {
  let changed = false;
  const next = blocksByChapter.map((blocks, chapter) => {
    const measure = measures[chapter];
    if (!measure) return blocks;
    const capacities = capacitiesFor(measure);
    const tooTall = new Set(oversizeBlocks(measure.blocks, capacities));
    if (tooTall.size === 0) return blocks;
    return blocks.flatMap((block, index) => {
      if (!tooTall.has(index)) return [block];
      const height = measure.blocks[index].bottom - measure.blocks[index].top;
      const pieces =
        block.kind === "p"
          ? splitParagraph(block, paragraphPieces(height, capacities))
          : splitOversize(block, rowsPerPiece);
      if (pieces.length > 1) changed = true;
      return pieces;
    });
  });
  return changed ? next : null;
}

/**
 * Which entries each contents sheet holds: as many as fit under the
 * heading, then a new sheet. Always at least one sheet, even for no entry.
 */
function contentsSheets(contents: ContentsMeasure | null, count: number): SheetSpec[] {
  if (!contents || contents.entries.length !== count || count === 0) {
    return [{ kind: "contents", from: 0, to: count - 1 }];
  }
  const room = Math.max(0, SHEET_CONTENT.height - contents.heading);
  return packPages(contents.entries, { first: room, rest: room }).map(([from, to]) => ({ kind: "contents", from, to }));
}

/** Cover, blank, title, contents, then every chapter cut into sheets. Pure. */
export function buildLayout(
  blocksByChapter: Block[][],
  measures: ChapterMeasure[],
  contents: ContentsMeasure | null = null,
): BookLayout {
  const sheets: SheetSpec[] = [
    { kind: "cover" },
    { kind: "blank" },
    { kind: "title" },
    ...contentsSheets(contents, blocksByChapter.length),
  ];
  const chapterStart: number[] = [];
  const chapterFolio: number[] = [];
  let folio = 1;

  blocksByChapter.forEach((blocks, chapter) => {
    const measure = measures[chapter];
    const pages = measure ? packPages(measure.blocks, capacitiesFor(measure)) : [];
    chapterStart.push(sheets.length);
    chapterFolio.push(folio);
    if (pages.length === 0) {
      sheets.push({ kind: "chapter", chapter, blocks: [], folio });
      folio += 1;
      return;
    }
    pages.forEach(([from, to], page) => {
      sheets.push({
        kind: page === 0 ? "chapter" : "body",
        chapter,
        /* Pieces of one paragraph that share this page read as one. */
        blocks: joinPieces(blocks.slice(from, to + 1)),
        folio,
      });
      folio += 1;
    });
  });

  return { sheets, chapterStart, chapterFolio };
}

/**
 * Renders every chapter's opener, running head and blocks in an invisible
 * column the width of a sheet's content, and the table of contents with
 * every entry, waits for the fonts, measures, and reports once. Mount it
 * with a `key` that changes when the inputs do.
 */
export function LayoutMeasurer({
  chapters,
  blocksByChapter,
  design,
  theme,
  bookTitle,
  onMeasured,
}: {
  chapters: ChapterSource[];
  blocksByChapter: Block[][];
  design: BookDesign;
  theme: BookTheme;
  bookTitle: string;
  onMeasured: (measures: ChapterMeasure[], contents: ContentsMeasure | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  /* The paperback interior's openers stay inside the margins; measure the
     opener the sheets will actually draw. */
  const bleed = useSheetBleed();
  const report = useRef(onMeasured);
  useEffect(() => {
    report.current = onMeasured;
  });

  useEffect(() => {
    let cancelled = false;
    const measure = () => {
      const host = root.current;
      if (!host || cancelled) return;
      const measures: ChapterMeasure[] = Array.from(
        host.querySelectorAll<HTMLElement>("[data-measure-chapter]"),
      ).map((column) => {
        const opener = column.querySelector<HTMLElement>("[data-measure-opener]");
        const head = column.querySelector<HTMLElement>("[data-measure-head]");
        const body = column.querySelector<HTMLElement>("[data-measure-body]");
        const blocks: MeasuredBlock[] = body
          ? Array.from(body.querySelectorAll<HTMLElement>("[data-block]")).map((el) => ({
              kind: (el.dataset.kind ?? "p") as MeasuredBlock["kind"],
              top: el.offsetTop,
              bottom: el.offsetTop + el.offsetHeight,
            }))
          : [];
        return {
          /* The opener column carries the sheet's top padding so a bleeding
             band (negative top margin) measures what it really costs below
             the content's top edge; a plain opener measures its own height. */
          opener: Math.max(0, (opener?.offsetHeight ?? SHEET.padTop) - SHEET.padTop) + OPENER_GAP,
          head: head?.offsetHeight ?? 0,
          blocks,
        };
      });
      const probe = host.querySelector<HTMLElement>("[data-measure-contents]");
      const list = probe?.querySelector<HTMLElement>("[data-contents-list]");
      const contents: ContentsMeasure | null =
        probe && list
          ? {
              heading: list.offsetTop,
              entries: Array.from(probe.querySelectorAll<HTMLElement>("[data-contents-entry]")).map((el) => ({
                kind: "li" as const,
                top: el.offsetTop,
                bottom: el.offsetTop + el.offsetHeight,
              })),
            }
          : null;
      report.current(measures, contents);
    };

    /* Lay the column out before asking about fonts: a face that only some
       characters need (a symbol, an emoji) starts loading when the layout
       meets that character, and only then does `fonts.ready` wait for it. */
    root.current?.getBoundingClientRect();
    /* Fonts that are still loading would make every height wrong. */
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (fonts?.ready) {
      fonts.ready.then(measure, measure);
    } else {
      measure();
    }
    return () => {
      cancelled = true;
    };
  }, [blocksByChapter, design, theme, bookTitle, bleed]);

  return (
    <div
      ref={root}
      aria-hidden="true"
      lang="en"
      style={{ ...bookVars(theme), width: SHEET_CONTENT.width }}
      className={cn(
        "book-page pointer-events-none absolute left-[-20000px] top-0 text-foreground/85",
        design.typeface === "serif" ? "font-book" : "font-sans",
      )}
    >
      {chapters.map((chapter, index) => (
        <div key={chapter.id} data-measure-chapter="" className="relative pt-px">
          <div data-measure-opener="" style={{ paddingTop: SHEET.padTop }}>
            <Opener design={design} theme={theme} number={index + 1} title={chapter.title} bleed={bleed} fixed />
          </div>
          {/* The running head's bottom margin is part of what it costs a page. */}
          <div data-measure-head="" className="flex flex-col">
            <RunningHead design={design} accent={theme.accent} bookTitle={bookTitle} />
          </div>
          <div data-measure-body="" className="relative">
            <BookBlocks
              blocks={blocksByChapter[index] ?? []}
              design={design}
              theme={theme}
              dropCap={design.dropCap}
              className="[&>:first-child>:first-child]:mt-0"
            />
          </div>
        </div>
      ))}
      {/* The table of contents as a contents sheet sets it, every entry in
          one column, to learn how many entries a sheet holds. */}
      <div data-measure-contents="" className="relative flex flex-col">
        <ContentsBody entries={chapters.map((chapter) => ({ title: chapter.title, folio: 0 }))} theme={theme} />
      </div>
    </div>
  );
}

/**
 * Chapters in, sheets out — the whole measuring dance, for whoever renders
 * the sheets: the studio's reader and the print page behind the PDF.
 *
 * Pass 1 measures the blocks as split; while some block would be clipped
 * and can be broken up (a long table, a paragraph too long for the room
 * under the opener or for a page), another pass measures smaller pieces:
 * eight rows, then four, two, one; paragraphs between sentences, then
 * between words. `measurer` must be rendered by
 * the caller while `layout` is null. `version` counts finished layouts;
 * `source` is the chapters the current layout was built from.
 */
export function useBookLayout(
  chapters: ChapterSource[],
  design: BookDesign,
  theme: BookTheme,
  bookTitle: string,
): { layout: BookLayout | null; source: ChapterSource[]; measurer: ReactNode; version: number } {
  const [blocksByChapter, setBlocksByChapter] = useState<Block[][]>(() => chapterBlocks(chapters));
  const [pass, setPass] = useState(1);
  const [layout, setLayout] = useState<BookLayout | null>(null);
  const [source, setSource] = useState(chapters);
  const [version, setVersion] = useState(0);

  /* Any change to the text or the look starts over. The parent may hand a
     new array on every render; only a change in content counts. */
  const inputsKey = useMemo(
    () => JSON.stringify([chapters.map((c) => [c.id, c.title, c.markdown]), design, theme.id, bookTitle]),
    [chapters, design, theme.id, bookTitle],
  );
  const lastInputs = useRef(inputsKey);
  useEffect(() => {
    if (lastInputs.current === inputsKey) return;
    lastInputs.current = inputsKey;
    setSource(chapters);
    setBlocksByChapter(chapterBlocks(chapters));
    setPass(1);
    setLayout(null);
  }, [inputsKey, chapters]);

  function handleMeasured(measures: ChapterMeasure[], contents: ContentsMeasure | null) {
    if (pass < 4) {
      const split = splitOversizeBlocks(blocksByChapter, measures, Math.max(1, 8 >> (pass - 1)));
      if (split) {
        setBlocksByChapter(split);
        setPass(pass + 1);
        return;
      }
    }
    setLayout(buildLayout(blocksByChapter, measures, contents));
    setVersion((v) => v + 1);
  }

  const measurer =
    layout == null ? (
      <LayoutMeasurer
        key={pass}
        chapters={source}
        blocksByChapter={blocksByChapter}
        design={design}
        theme={theme}
        bookTitle={bookTitle}
        onMeasured={handleMeasured}
      />
    ) : null;

  return { layout, source, measurer, version };
}
