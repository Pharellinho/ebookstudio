import "server-only";
import { readFile } from "fs/promises";
import path from "path";
import fontkit from "@pdf-lib/fontkit";
import type { PDFDocument, PDFFont } from "pdf-lib";

/**
 * The fonts a printer accepts: real font files embedded in the PDF.
 *
 * The downloadable files use the PDF's built-in Helvetica, which costs
 * nothing and every reader has. A print shop is stricter: Lulu rejects a
 * file whose fonts are not embedded, and the built-in ones never are. So
 * the files sent to the printer carry DM Sans (SIL Open Font License, the
 * licence sits next to the fonts in ./fonts/OFL.txt), subset to the
 * characters actually used so each PDF only grows by a few kilobytes.
 *
 * The font files are read from disk at run time, which the file tracer
 * cannot see: next.config.ts lists them in outputFileTracingIncludes for
 * every route that renders print files. A route added later that renders
 * them must be added there too, or it fails in production only.
 */

const FONT_DIR = path.join(process.cwd(), "src/lib/export/fonts");

/* Read once per server instance; the bytes never change. */
let files: Promise<{ regular: Buffer; bold: Buffer }> | null = null;

function fontFiles(): Promise<{ regular: Buffer; bold: Buffer }> {
  if (!files) {
    files = Promise.all([
      readFile(path.join(FONT_DIR, "DMSans-Regular.ttf")),
      readFile(path.join(FONT_DIR, "DMSans-Bold.ttf")),
    ]).then(([regular, bold]) => ({ regular, bold }));
    /* A failed read (missing file) must not be cached forever. */
    files.catch(() => {
      files = null;
    });
  }
  return files;
}

export async function embedPrintFonts(pdf: PDFDocument): Promise<{ regular: PDFFont; bold: PDFFont }> {
  pdf.registerFontkit(fontkit);
  const { regular, bold } = await fontFiles();
  return {
    regular: await pdf.embedFont(regular, { subset: true }),
    bold: await pdf.embedFont(bold, { subset: true }),
  };
}
