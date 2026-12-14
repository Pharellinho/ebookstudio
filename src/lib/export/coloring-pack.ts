import "server-only";
import { deflateSync } from "zlib";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "pdf-lib";
import type { BookRow } from "@/lib/books";
import { parseColoringSettings } from "@/lib/coloring";
import { listPages } from "@/lib/coloring-pages";
import { downloadCoverArt } from "@/lib/covers";
import type { CoverImage } from "@/lib/export/document";
import { renderColoringPdf } from "@/lib/export/coloring-pdf";
import { renderCoverWrap } from "@/lib/export/cover-wrap";
import { kdpCoverDimensions } from "@/lib/print/kdp";
import { ageBandLabel } from "@/lib/coloring";

/**
 * The pack of a coloring book: the KDP files, the printables, and the
 * pictures as single files for those who sell pages one by one.
 *
 *   <title>/
 *     READ-ME.txt       what goes to which store
 *     cover.jpg
 *     Amazon KDP/       paperback-interior.pdf, paperback-cover.pdf
 *     Printables/       printable.pdf, pages/01.png …   (Etsy, Gumroad, your own site)
 *
 * Every file is in the zip once. It used to hold one folder per store with
 * the same PDF and PNGs copied into each, which put every picture in the
 * zip seven times: a book of a couple of dozen pages could pass the 50 MB a
 * single upload to storage accepts, and its download then failed every time.
 */

export const KDP_MIN_INTERIOR_PAGES = 24;

function slugOf(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "coloring-book"
  );
}

function folderName(title: string): string {
  return title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Coloring book";
}

function readMe(input: {
  title: string;
  author: string;
  pictures: number;
  interiorPages: number;
  hasInterior: boolean;
  coverName: string | null;
  blankVersos: boolean;
}): string {
  const cover = input.coverName ?? "cover.jpg";
  return [
    input.title,
    input.author ? `by ${input.author}` : "",
    "",
    `A coloring book of ${input.pictures} pictures, 8.5 x 11 in, black lines on white.`,
    "Each file is in this pack once; here is what goes to which store.",
    "",
    input.coverName
      ? `${cover.padEnd(25)} The front cover on its own: the main image of your listing, on every store.`
      : "(no cover yet)            Generate one in the book's Cover section and export again.",
    "",
    "Amazon KDP (paperback): the \"Amazon KDP\" folder",
    input.hasInterior
      ? `  paperback-interior.pdf  Upload as the manuscript: ${input.interiorPages} pages${input.blankVersos ? ", a blank page behind every picture so markers do not show through" : ""}. Choose 8.5 x 11 in, white paper, no bleed.`
      : `  (no paperback interior)  KDP prints books of ${KDP_MIN_INTERIOR_PAGES} pages or more; this one would have ${input.interiorPages}. Add pictures, or turn on blank pages behind each picture, and export again.`,
    input.hasInterior && input.coverName
      ? "  paperback-cover.pdf     The full print cover: back, spine and front, with bleed, sized by KDP's own calculator for this page count on white paper. Upload it as the cover PDF."
      : "",
    "",
    "Etsy, Gumroad, your own site (printables): the \"Printables\" folder",
    "  printable.pdf           The whole book with the cover on page 1, to sell as a file.",
    "  pages/                  Every picture as its own PNG, to sell pages one by one or to print at home.",
    "  The same files go to each of these stores: upload printable.pdf (and the pages, if you sell",
    "  them singly) as the digital download, and the cover as the listing picture.",
    "",
    "Made with EbookStudio.",
  ]
    .filter((line) => line !== undefined)
    .join("\n") + "\n";
}

/**
 * One picture, ready to be written once and placed in both PDFs.
 *
 * A page is stored as an 8-bit grey PNG, but it only holds ink and paper:
 * one bit per pixel says the same thing in a much smaller file. The PNG's
 * compressed pixels (its IDAT data) are also exactly what a PDF image can
 * carry with a PNG predictor, so the PDFs embed them as they are. pdf-lib's
 * own embedPng decodes every picture to about 23 MB of RGB and holds it
 * until the PDF is saved: two PDFs of a 40-page book went past the memory
 * of a Vercel function.
 */
export type Picture = { png: Buffer; idat: Buffer; width: number; height: number };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** Decodes one stored page (the only full-size copy in memory, briefly) into a 1-bit picture. */
export function toPicture(source: Buffer): Picture {
  const { width, height, data } = PNG.sync.read(source);
  const stride = Math.ceil(width / 8) + 1; // a filter byte (0: none) before each row
  const raw = Buffer.alloc(stride * height); // all zero: ink
  for (let y = 0; y < height; y += 1) {
    const row = y * stride + 1;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const paper = data[i + 3] < 128 || data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114 >= 128_000;
      if (paper) raw[row + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 1; // bit depth
  header[9] = 0; // greyscale
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = pngChunk("IHDR", header);
  const idat = deflateSync(raw, { level: 9 });
  const png = Buffer.concat([signature, ihdr, pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
  /* The IDAT data inside the PNG itself, so each picture is held once. */
  const start = signature.length + ihdr.length + 8;
  return { png, idat: png.subarray(start, start + idat.length), width, height };
}

/* Same sheet and margin as the front pages of coloring-pdf. */
const PICTURE_MARGIN = 36; // 0.5 in, KDP's minimum is 0.25

/*
 * The "print" layout, for a printed and bound book (Lulu): 0.5 in from the
 * top, the bottom and the outer edge, 0.75 in on the binding side, where
 * the pages curve into the spine and a picture set too close disappears
 * into the fold. The binding is on the left of a right-hand page (an odd
 * page number) and on the right of a left-hand one.
 */
const PRINT_MARGIN = 36; // 0.5 in
const PRINT_INSIDE_MARGIN = 54; // 0.75 in

export type WithPicturesOptions = {
  /** A blank page after every picture, so markers never show through. */
  blankVersos: boolean;
  /** "centered" (default): the same margin all round, as in the download. "print": a wider binding margin. */
  layout?: "centered" | "print";
  /** Blank pages appended at the end until the file has this many pages. */
  padTo?: number;
};

/** Where a picture may sit on page number `pageNumber` (1-based), in PDF points from the bottom left. */
function pictureBox(
  sheet: { width: number; height: number },
  layout: "centered" | "print",
  pageNumber: number,
): { x: number; y: number; width: number; height: number } {
  if (layout === "print") {
    const recto = pageNumber % 2 === 1;
    const left = recto ? PRINT_INSIDE_MARGIN : PRINT_MARGIN;
    const right = recto ? PRINT_MARGIN : PRINT_INSIDE_MARGIN;
    return {
      x: left,
      y: PRINT_MARGIN,
      width: sheet.width - left - right,
      height: sheet.height - PRINT_MARGIN * 2,
    };
  }
  return {
    x: PICTURE_MARGIN,
    y: PICTURE_MARGIN,
    width: sheet.width - PICTURE_MARGIN * 2,
    height: sheet.height - PICTURE_MARGIN * 2,
  };
}

/**
 * The pictures appended to a PDF that holds the front pages, each one
 * fitted inside the margins, keeping its shape, as a 1-bit image whose
 * pixels are the PNG's own.
 */
export async function withPictures(
  front: Buffer,
  pictures: Picture[],
  options: WithPicturesOptions,
): Promise<{ file: Buffer; pages: number }> {
  const layout = options.layout ?? "centered";
  const pdf = await PDFDocument.load(front, { updateMetadata: false });
  const sheet = pdf.getPage(0).getSize();
  for (const picture of pictures) {
    const box = pictureBox(sheet, layout, pdf.getPageCount() + 1);
    const image = pdf.context.register(
      pdf.context.stream(picture.idat, {
        Type: "XObject",
        Subtype: "Image",
        Width: picture.width,
        Height: picture.height,
        ColorSpace: "DeviceGray",
        BitsPerComponent: 1,
        Filter: "FlateDecode",
        DecodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 1, Columns: picture.width },
      }),
    );
    const scale = Math.min(box.width / picture.width, box.height / picture.height);
    const width = picture.width * scale;
    const height = picture.height * scale;
    /* Centred: the very arithmetic the download always used, so its files
       do not move by a rounding digit. */
    const x = layout === "print" ? box.x + (box.width - width) / 2 : (sheet.width - width) / 2;
    const y = layout === "print" ? box.y + (box.height - height) / 2 : (sheet.height - height) / 2;
    const page = pdf.addPage([sheet.width, sheet.height]);
    const name = page.node.newXObject("Image", image);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(width, 0, 0, height, x, y),
      drawObject(name),
      popGraphicsState(),
    );
    if (options.blankVersos) pdf.addPage([sheet.width, sheet.height]);
  }
  /* A printer binds a set number of pages (Lulu: 32 at least, an even
     count); the rest of the book is blank paper. */
  while (options.padTo && pdf.getPageCount() < options.padTo) pdf.addPage([sheet.width, sheet.height]);
  const bytes = await pdf.save({ useObjectStreams: true });
  return { file: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), pages: pdf.getPageCount() };
}

/**
 * Every picture of a finished coloring book, in page order, as 1-bit
 * pictures. Throws "pages_not_ready" unless every page is drawn.
 */
export async function loadColoringPictures(bookId: string): Promise<Picture[]> {
  const rows = await listPages(bookId);
  const ready = rows.filter((row) => row.status === "ready" && row.image_path);
  if (rows.length === 0 || ready.length !== rows.length) throw new Error("pages_not_ready");

  const stored = await Promise.all(
    ready.map(async (row) => {
      const bytes = await downloadCoverArt(row.image_path!);
      if (!bytes) throw new Error(`page ${row.position + 1} missing from storage`);
      return bytes;
    }),
  );
  /* One page decoded at a time; only the small 1-bit files are kept. */
  const pictures: Picture[] = [];
  for (let index = 0; index < stored.length; index += 1) {
    pictures.push(toPicture(stored[index]));
    stored[index] = Buffer.alloc(0);
  }
  return pictures;
}

/** The two lines on the back of a coloring book's print cover. */
export function coloringCoverDescription(book: BookRow, pictures: number): string[] {
  const settings = parseColoringSettings(book.settings ?? null);
  const ageLabel = settings && settings !== "invalid" ? ageBandLabel(settings.ageBand) : null;
  return [
    `A coloring book of ${pictures} pictures${ageLabel ? `, for ages ${ageLabel}` : ""}.`,
    "Bold black lines on white, one picture per page, 8.5 × 11 inches.",
  ];
}

export async function renderColoringPack(input: {
  book: BookRow;
  cover: CoverImage | null;
  /** Dev bench only: build the print files even under KDP's page minimum. */
  ignoreMinimum?: boolean;
}): Promise<{ file: Buffer; name: string; pages: number }> {
  const { book } = input;
  const settings = parseColoringSettings(book.settings ?? null);
  const blankVersos = settings && settings !== "invalid" ? Boolean(settings.blankVersos) : false;
  const title = book.title ?? book.outline?.title ?? "Coloring book";
  const subtitle = book.subtitle ?? book.outline?.subtitle ?? null;
  const author = (book.cover_author ?? "").trim();

  const pictures = await loadColoringPictures(book.id);

  /* The front pages (cover, title, "belongs to") come from coloring-pdf,
     the pictures are added here; one PDF after the other. */
  const front = (variant: "digital" | "print") =>
    renderColoringPdf({
      title,
      subtitle,
      author,
      pages: [],
      cover: variant === "digital" ? input.cover : null,
      variant,
      blankVersos,
    });
  const digital = await withPictures((await front("digital")).file, pictures, { blankVersos: false });
  const print = await withPictures((await front("print")).file, pictures, { blankVersos });
  const hasInterior = print.pages >= KDP_MIN_INTERIOR_PAGES || Boolean(input.ignoreMinimum);
  /* The print cover: dimensions from KDP's arithmetic for this exact
     interior, never guessed; the wrap draws whatever it is handed. */
  const printCover =
    hasInterior && input.cover
      ? await renderCoverWrap({
          front: input.cover,
          title,
          subtitle,
          author,
          description: coloringCoverDescription(book, pictures.length),
          dimensions: kdpCoverDimensions({ pageCount: print.pages, trimWidth: 8.5, trimHeight: 11, paper: "white" }),
        })
      : null;
  const coverName = input.cover ? (input.cover.type === "png" ? "cover.png" : "cover.jpg") : null;

  const root = folderName(title);
  const zip = new JSZip();
  /* PDFs, PNGs and the cover are compressed already: stored as they are,
     which is as small and much faster. Only the READ-ME is deflated. */
  const put = (path: string, data: Buffer) => zip.file(`${root}/${path}`, data, { compression: "STORE" });

  zip.file(
    `${root}/READ-ME.txt`,
    readMe({ title, author, pictures: pictures.length, interiorPages: print.pages, hasInterior, coverName, blankVersos }),
    { compression: "DEFLATE" },
  );
  if (input.cover && coverName) put(coverName, input.cover.data);
  if (hasInterior) put("Amazon KDP/paperback-interior.pdf", print.file);
  if (printCover) put("Amazon KDP/paperback-cover.pdf", printCover);
  put("Printables/printable.pdf", digital.file);
  pictures.forEach((picture, index) => put(`Printables/pages/${String(index + 1).padStart(2, "0")}.png`, picture.png));

  const file = await zip.generateAsync({ type: "nodebuffer" });
  return { file, name: `${slugOf(title)}-coloring-pack.zip`, pages: digital.pages };
}
