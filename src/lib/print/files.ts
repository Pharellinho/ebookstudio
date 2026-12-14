import "server-only";
import type { BookRow } from "@/lib/books";
import { listPages } from "@/lib/coloring-pages";
import { renderColoringPdf } from "@/lib/export/coloring-pdf";
import { coloringCoverDescription, loadColoringPictures, withPictures } from "@/lib/export/coloring-pack";
import { renderCoverWrap } from "@/lib/export/cover-wrap";
import type { CoverImage } from "@/lib/export/document";

/**
 * The two PDFs the printer (Lulu) receives for a printed coloring book.
 *
 * They are built from the same pieces as the downloadable pack, with what
 * a print shop needs on top:
 *   - fonts embedded in the file (Lulu rejects a PDF whose fonts are not);
 *   - a blank page behind every picture, whatever the author chose for the
 *     download: markers on a printed sheet go through the paper;
 *   - a wider margin on the binding side, so no picture disappears into
 *     the fold;
 *   - blank pages at the end up to the page count the order was priced
 *     and quoted for (Lulu binds 32 pages at least, an even count).
 * That page count is decided before payment (it sets the printer's cost)
 * and is checked again here: if the book changed since, the files would
 * not match what was paid for, so nothing is sent.
 */

/* Lulu's numbers for an 8.5 × 11 in paperback, inches. */
const TRIM_WIDTH_IN = 8.5;
const BLEED_IN = 0.125;
const SAFETY_IN = 0.5;

/**
 * Builds the interior and the full-wrap cover. `pageCount` is the interior
 * page count the order was quoted for (coloringPrintPageCount of the
 * pictures); `coverSize` is Lulu's own cover size for that count, from
 * POST /cover-dimensions/ in inches, bleed included.
 *
 * Throws "pages_not_ready" when a page is not drawn, "page_count_mismatch"
 * when the book no longer gives `pageCount` pages.
 */
export async function renderColoringPrintFiles(input: {
  book: BookRow;
  cover: CoverImage;
  pageCount: number;
  coverSize: { widthIn: number; heightIn: number };
}): Promise<{ interior: Buffer; cover: Buffer; pageCount: number }> {
  const { book, cover, pageCount, coverSize } = input;
  const title = book.title ?? book.outline?.title ?? "Coloring book";
  const subtitle = book.subtitle ?? book.outline?.subtitle ?? null;
  const author = (book.cover_author ?? "").trim();

  const pictures = await loadColoringPictures(book.id);

  /* Front pages (title, "belongs to") typeset with the embedded fonts,
     then the pictures appended as 1-bit images, one per right-hand page. */
  const front = await renderColoringPdf({
    title,
    subtitle,
    author,
    pages: [],
    cover: null,
    variant: "print",
    blankVersos: true,
    fonts: "embedded",
  });
  const interior = await withPictures(front.file, pictures, { blankVersos: true, layout: "print", padTo: pageCount });
  if (interior.pages !== pageCount) throw new Error("page_count_mismatch");

  /* The cover sheet as Lulu sized it: back + spine + front + bleed. The
     spine is what is left once both faces and both bleeds are out; Lulu's
     calculator already rounded it for this paper and page count. */
  const spineWidth = Math.max(0, coverSize.widthIn - 2 * TRIM_WIDTH_IN - 2 * BLEED_IN);
  const coverFile = await renderCoverWrap({
    front: cover,
    title,
    subtitle,
    author,
    description: coloringCoverDescription(book, pictures.length),
    dimensions: {
      totalWidth: coverSize.widthIn,
      height: coverSize.heightIn,
      spineWidth,
      bleed: BLEED_IN,
      safety: SAFETY_IN,
    },
    fonts: "embedded",
  });

  return { interior: interior.file, cover: coverFile, pageCount: interior.pages };
}

/**
 * How many pages a coloring book has, and how many are drawn and stored.
 * The order is only possible when both are equal (and not zero); the
 * printed page count derives from `total`.
 */
export async function coloringPicturesCount(bookId: string): Promise<{ total: number; ready: number }> {
  const rows = await listPages(bookId);
  return {
    total: rows.length,
    ready: rows.filter((row) => row.status === "ready" && row.image_path).length,
  };
}
