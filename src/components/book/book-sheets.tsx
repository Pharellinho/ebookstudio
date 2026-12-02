"use client";

import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { BookDesign, BookTheme } from "@/lib/book-design";
import { cn } from "@/lib/cn";
import type { Block } from "@/lib/paginate";
import {
  BookBlocks,
  Opener,
  RunningHead,
  Rule,
  WEIGHT,
  bookVars,
  isLight,
  type OpenerBleed,
} from "@/components/book/book-page";

/**
 * The fixed-size sheets of the reading view.
 *
 * Every sheet is laid out at exactly SHEET.width × SHEET.height CSS pixels,
 * whatever the screen, and scaled as a whole to the size the flip deck gives
 * a page. That is what lets the pagination measure once and stay right: the
 * text never reflows, it only gets bigger or smaller.
 */
export const SHEET = {
  width: 460,
  height: 690,
  padX: 40,
  padTop: 44,
  /** Bottom padding, folio included. */
  padBottom: 44,
} as const;

/** Room for content between the paddings. */
export const SHEET_CONTENT = {
  width: SHEET.width - SHEET.padX * 2,
  height: SHEET.height - SHEET.padTop - SHEET.padBottom,
} as const;

/** Space between a chapter opener and its first block (`mt-10`). */
export const OPENER_GAP = 40;

/** The opener's bleed on a sheet: the sheet's own padding, no responsive variants. */
export const SHEET_BLEED: OpenerBleed = {
  x: "-mx-10 px-10",
  top: "-mt-11",
  padTop: "pt-11",
  padTopCompact: "pt-7",
};

/**
 * The paperback interior is a no-bleed 6 × 9 PDF: KDP refuses ink within
 * 0.25 in of the trim, and the pages move 0.1 in towards the outside edge
 * for the gutter. So the band stops short of the edges: 20px into the top
 * margin and 8px into the side ones (0.31 in from the top trim, 0.32 in
 * from the outside one once shifted). Its paddings are chosen so it costs
 * exactly the height SHEET_BLEED's band costs below the text's top edge,
 * which keeps the interior paginated like the Preview, page for page.
 */
export const PRINT_BLEED: OpenerBleed = {
  x: "-mx-2 px-2",
  top: "-mt-5",
  padTop: "pt-5",
  padTopCompact: "pt-3",
  padBottomCompact: "pb-3",
};

/**
 * True on the pages of the paperback interior. The print page provides it;
 * the sheets then leave the paper white, keep the openers inside the
 * margins and lift the folio clear of the trim. Everywhere else (the
 * Preview, the digital PDF) the sheets bleed and tint as designed.
 */
export const PrintInterior = createContext(false);

/** The opener bleed for where the sheet is rendered. */
export function useSheetBleed(): OpenerBleed {
  return useContext(PrintInterior) ? PRINT_BLEED : SHEET_BLEED;
}

function typeface(design: BookDesign) {
  return design.typeface === "serif" ? "font-book" : "font-sans";
}

/** The paper: fixed size, padding, folio pinned to the foot. */
export function SheetFrame({
  design,
  theme,
  folio,
  children,
  className,
}: {
  design: BookDesign;
  theme: BookTheme;
  folio?: number | string;
  children: ReactNode;
  className?: string;
}) {
  const print = useContext(PrintInterior);
  return (
    <div
      lang="en"
      style={{
        ...bookVars(theme),
        width: SHEET.width,
        height: SHEET.height,
        paddingLeft: SHEET.padX,
        paddingRight: SHEET.padX,
        paddingTop: SHEET.padTop,
        paddingBottom: SHEET.padBottom,
      }}
      className={cn(
        "book-page relative flex flex-col overflow-hidden text-foreground/85",
        /* The warm paper tint is for screens. Printed, it would be a wash of
           ink to the trim on every page of a no-bleed interior. */
        !print && "bg-[#fdfbf7]",
        typeface(design),
        className,
      )}
    >
      {/* No overflow clip on this box: the banner opener bleeds past it on
          purpose. The sheets clip their block area themselves, so nothing
          can run under the folio. */}
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {folio != null ? (
        /* In print the folio sits 0.31 in above the trim, clear of KDP's
           0.25 in; 16px would put it at 0.21 in. */
        <p
          className={cn(
            "pointer-events-none absolute inset-x-0 text-center text-[0.68rem] tabular-nums tracking-[0.2em] text-foreground/35",
            print ? "bottom-6" : "bottom-4",
          )}
        >
          {folio}
        </p>
      ) : null}
    </div>
  );
}

/** The first sheet of a chapter: opener, then the blocks that fit under it. */
export function ChapterSheet({
  design,
  theme,
  number,
  title,
  blocks,
  folio,
}: {
  design: BookDesign;
  theme: BookTheme;
  number: number;
  title: string;
  blocks: Block[];
  folio: number;
}) {
  const bleed = useSheetBleed();
  return (
    <SheetFrame design={design} theme={theme} folio={folio}>
      <div className="shrink-0">
        <Opener design={design} theme={theme} number={number} title={title} bleed={bleed} fixed />
      </div>
      <div className="mt-10 min-h-0 flex-1 overflow-hidden">
        <BookBlocks blocks={blocks} design={design} theme={theme} dropCap={design.dropCap} />
      </div>
    </SheetFrame>
  );
}

/** A continuation sheet: running head, then blocks. */
export function BodySheet({
  design,
  theme,
  bookTitle,
  blocks,
  folio,
}: {
  design: BookDesign;
  theme: BookTheme;
  bookTitle: string;
  blocks: Block[];
  folio: number;
}) {
  return (
    <SheetFrame design={design} theme={theme} folio={folio}>
      <div className="shrink-0">
        <RunningHead design={design} accent={theme.accent} bookTitle={bookTitle} />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <BookBlocks blocks={blocks} design={design} theme={theme} />
      </div>
    </SheetFrame>
  );
}

/** The cover: the chosen picture, or the title set on the accent when there is none yet. */
export function CoverSheet({
  url,
  title,
  subtitle,
  author,
  design,
  theme,
}: {
  url: string | null;
  title: string;
  subtitle: string | null;
  author: string;
  design: BookDesign;
  theme: BookTheme;
}) {
  if (url) {
    return (
      <div style={{ width: SHEET.width, height: SHEET.height }} className="relative overflow-hidden bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={`Cover of ${title}`} draggable={false} className="h-full w-full object-cover" />
      </div>
    );
  }
  const onAccent = isLight(theme.accent) ? "text-foreground" : "text-white";
  return (
    <div
      lang="en"
      style={{ width: SHEET.width, height: SHEET.height, backgroundColor: theme.accent, padding: SHEET.padX }}
      className={cn("flex flex-col overflow-hidden", typeface(design), onAccent)}
    >
      <p className={cn("mt-16 font-display text-[2.6rem] leading-[1.05] tracking-tight", WEIGHT[theme.headingWeight])}>{title}</p>
      {subtitle ? <p className="mt-6 text-[1.05rem] leading-snug opacity-80">{subtitle}</p> : null}
      {author ? <p className="mt-auto text-[0.8rem] uppercase tracking-[0.2em] opacity-75">{author}</p> : null}
    </div>
  );
}

/** The inside of the cover. Real books leave it blank; so does this one. */
export function BlankSheet({ design, theme }: { design: BookDesign; theme: BookTheme }) {
  return (
    <SheetFrame design={design} theme={theme}>
      <span className="sr-only">This page is intentionally blank.</span>
    </SheetFrame>
  );
}

/** Title page: title, rule, subtitle, author at the foot. */
export function TitleSheet({
  title,
  subtitle,
  author,
  design,
  theme,
}: {
  title: string;
  subtitle: string | null;
  author: string;
  design: BookDesign;
  theme: BookTheme;
}) {
  return (
    <SheetFrame design={design} theme={theme}>
      <div className="flex h-full flex-col items-center pt-24 text-center">
        <p className={cn("font-display text-[2rem] leading-[1.1] tracking-tight text-foreground", WEIGHT[theme.headingWeight])}>
          {title}
        </p>
        <Rule theme={theme} className="mx-auto mt-7" />
        {subtitle ? <p className="mt-6 max-w-[18rem] text-[0.98rem] leading-relaxed text-foreground/70">{subtitle}</p> : null}
        {author ? (
          <p className="mt-auto pb-2 text-[0.72rem] uppercase tracking-[0.24em]" style={{ color: theme.accent }}>
            {author}
          </p>
        ) : null}
      </div>
    </SheetFrame>
  );
}

export type ContentsEntry = { title: string; folio: number };

/**
 * The heading and the list of a contents sheet, apart from the sheet so the
 * layout measurer can set exactly the same markup and learn how many
 * entries a sheet holds. Every contents sheet repeats the heading.
 */
export function ContentsBody({
  entries,
  first = 0,
  theme,
}: {
  entries: ContentsEntry[];
  /** Index of the first entry in the whole book, for its number. */
  first?: number;
  theme: BookTheme;
}) {
  return (
    <>
      <p className={cn("text-center font-display text-[1.25rem] tracking-tight text-foreground", WEIGHT[theme.headingWeight])}>
        Contents
      </p>
      <Rule theme={theme} className="mx-auto mt-4" />
      <ol data-contents-list="" className="mt-8 space-y-2.5 text-[0.95rem]">
        {entries.map((entry, index) => (
          <li key={`${entry.title}-${first + index}`} data-contents-entry="" className="flex items-baseline gap-2">
            <span className="w-6 shrink-0 tabular-nums" style={{ color: theme.accent }}>
              {first + index + 1}
            </span>
            <span className="min-w-0 truncate">{entry.title}</span>
            <span aria-hidden="true" className="h-px min-w-4 flex-1 border-b border-dotted border-foreground/25" />
            <span className="shrink-0 tabular-nums text-foreground/50">{entry.folio}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

/**
 * One sheet of the table of contents, with the folios the pagination
 * settled on. A long book (a 25-chapter novel) gets as many sheets as its
 * entries need; the layout decides which entries each one holds.
 */
export function ContentsSheet({
  entries,
  first = 0,
  design,
  theme,
}: {
  entries: ContentsEntry[];
  first?: number;
  design: BookDesign;
  theme: BookTheme;
}) {
  return (
    <SheetFrame design={design} theme={theme}>
      <ContentsBody entries={entries} first={first} theme={theme} />
    </SheetFrame>
  );
}
