import { NextResponse, after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getBookForUser, listChapters } from "@/lib/books";
import { resolveTheme } from "@/lib/book-design";
import { bookDocumentFrom, loadCover, type BookDocument } from "@/lib/export/document";
import { DOCX_MIME, docxFileName, renderDocx } from "@/lib/export/docx";
import { EPUB_MIME, epubFileName, renderEpub } from "@/lib/export/epub";
import { PDF_MIME, pdfFileName, renderPdf } from "@/lib/export/pdf";
import { PACK_MIME, packFileName, renderPack } from "@/lib/export/pack";
import { renderColoringPack } from "@/lib/export/coloring-pack";
import { originAllowed } from "@/lib/request-origin";
import { checkRateLimit } from "@/lib/rate-limit";
import { planAllowsExport } from "@/lib/billing/plans";
import { loadBilling } from "@/lib/billing/subscription";
import { DOWNLOAD_SECONDS, deliverExport, sweepExpiredExports } from "@/lib/export/delivery";
import { refundAttempt } from "@/lib/export/quota";

type Params = { params: Promise<{ id: string }> };

/* A cold Chromium plus two PDFs of a long book: minutes, not seconds. Same
   ceiling as the generate route; lower it if a deploy is refused. */
export const maxDuration = 300;

/* An export starts a Chromium for up to a few minutes; a chapter is one
   model call. So fewer per hour than the 6 generations: five packs an hour
   is a whole afternoon of re-exporting for an author. Counted after every
   cheaper check, so a refused request never uses up an attempt, and given
   back when the export fails on our side: the author got no file.
   Runs, failed ones included, have their own never-refunded ceiling: the
   hard cap on how much browser time one account can burn, even when every
   export fails. */
const EXPORT_LIMIT = 5;
const EXPORT_RUN_LIMIT = 10;
const EXPORT_WINDOW_MS = 60 * 60 * 1000;

const FORMATS = ["pack", "docx", "pdf", "epub"] as const;
type Format = (typeof FORMATS)[number];

function isFormat(value: unknown): value is Format {
  return typeof value === "string" && (FORMATS as readonly string[]).includes(value);
}

/**
 * POST { format } → { url, name, pages, expiresIn }: a short-lived download
 * link, valid `expiresIn` seconds. A pack also says how many pages its
 * paperback interior has (`interiorPages`) and whether it made the pack
 * (`paperback`): that count comes from the PDF itself, so the Preview shows
 * it rather than its own estimate.
 *
 * Same door as every book route: the origin is ours, the user is signed in,
 * and the book is theirs, or it is "not found". Then the plan: the free
 * book is read on screen, the files come with a plan (402). DOCX is built from the document model;
 * PDF is the Preview's own pages, printed by a headless browser from the
 * token-protected print page. EPUB is reflowable XHTML from the model.
 */
export async function POST(request: Request, { params }: Params) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const billing = await loadBilling(userId);
  if (!planAllowsExport(billing.plan)) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }

  let payload: unknown = {};
  try {
    payload = await request.json();
  } catch {
    // An empty body means the default format.
  }
  const input = typeof payload === "object" && payload ? (payload as Record<string, unknown>) : {};
  const wanted = "format" in input ? input.format : "pack";
  if (!isFormat(wanted)) {
    return NextResponse.json({ error: "format_not_available" }, { status: 400 });
  }
  const variant = input.variant === "print" ? "print" : "digital";

  /* A coloring book is pictures, not chapters: its own pack only. */
  const coloring = book.format_slug === "coloring-book";
  if (coloring && wanted !== "pack") {
    return NextResponse.json({ error: "format_not_available" }, { status: 400 });
  }

  /* A book Scribe has not finished would ship with chapters missing and
     nothing to say so. A chapter the author emptied in the studio is not
     unfinished: it is left out, by every format (bookDocumentFrom and the
     print page skip it) and by the Preview, which says so. Checked before
     the rate limit, which only counts exports that actually run. The cover
     is not needed for this and is fetched only past the limit. */
  let document: BookDocument | null = null;
  if (!coloring) {
    const chapters = await listChapters(book.id);
    const unfinished = chapters.some((chapter) => chapter.status !== "ready");
    if (book.status !== "ready" || unfinished) {
      return NextResponse.json({ error: "book_not_finished" }, { status: 409 });
    }
    document = bookDocumentFrom(book, chapters);
    if (document.chapters.length === 0) {
      return NextResponse.json({ error: "nothing_to_export" }, { status: 409 });
    }
  }

  const quotaKey = `books:export:${userId}`;
  const rate = await checkRateLimit(quotaKey, { limit: EXPORT_LIMIT, windowMs: EXPORT_WINDOW_MS });
  if (!rate.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const runs = await checkRateLimit(`books:export-runs:${userId}`, { limit: EXPORT_RUN_LIMIT, windowMs: EXPORT_WINDOW_MS });
  if (!runs.ok) {
    await refundAttempt(quotaKey);
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  /* From here every way out but a delivered file gives the attempt back. */
  let delivered = false;
  try {
    /* The full-size cover from storage: downloaded only for an export that
       is going to run, never for one the limit or a check turned away.
       Never throws; a missing picture is not a failed export. */
    const cover = await loadCover(book);

    if (coloring) {
      try {
        const pack = await renderColoringPack({ book, cover });
        const url = await deliverExport({ userId, bookId: book.id, file: pack.file, name: pack.name, mime: PACK_MIME });
        delivered = true;
        return NextResponse.json({ url, name: pack.name, pages: pack.pages, expiresIn: DOWNLOAD_SECONDS });
      } catch (error) {
        const code = error instanceof Error && error.message === "pages_not_ready" ? "pages_not_ready" : "pack_failed";
        console.error("coloring pack failed", error);
        return NextResponse.json({ error: code }, { status: code === "pages_not_ready" ? 409 : 502 });
      }
    }

    const doc: BookDocument = { ...document!, cover };
    let file: Buffer;
    let name: string;
    let mime: string;
    let pages: number | null = null;
    let interior: { interiorPages: number; paperback: boolean } | null = null;
    if (wanted === "pack") {
      try {
        const pack = await renderPack({ origin: new URL(request.url).origin, document: doc, book, userId });
        file = pack.file;
        pages = pack.pages;
        interior = { interiorPages: pack.interiorPages, paperback: pack.paperback };
      } catch (error) {
        console.error("pack export failed", error);
        return NextResponse.json({ error: "pack_failed" }, { status: 502 });
      }
      name = packFileName(doc.meta.title);
      mime = PACK_MIME;
    } else if (wanted === "pdf") {
      try {
        const pdf = await renderPdf({ origin: new URL(request.url).origin, bookId: book.id, userId, variant });
        file = pdf.file;
        pages = pdf.pages;
      } catch (error) {
        console.error("pdf export failed", error);
        return NextResponse.json({ error: "pdf_failed" }, { status: 502 });
      }
      name = pdfFileName(doc.meta.title, variant === "print" ? "kdp-interior" : undefined);
      mime = PDF_MIME;
    } else if (wanted === "epub") {
      const { design, theme } = resolveTheme(book.format_slug, book.theme, book.id);
      file = await renderEpub(doc, design, theme);
      name = epubFileName(doc.meta.title);
      mime = EPUB_MIME;
    } else {
      const { design, theme } = resolveTheme(book.format_slug, book.theme, book.id);
      file = await renderDocx(doc, design, theme);
      name = docxFileName(doc.meta.title);
      mime = DOCX_MIME;
    }

    try {
      const url = await deliverExport({ userId, bookId: book.id, file, name, mime });
      delivered = true;
      return NextResponse.json({ url, name, pages, expiresIn: DOWNLOAD_SECONDS, ...interior });
    } catch (error) {
      console.error("export delivery failed", error);
      return NextResponse.json({ error: "pack_failed" }, { status: 502 });
    }
  } finally {
    if (!delivered) await refundAttempt(quotaKey);
    /* Every export whose link has died, whoever made it and whether or not
       its book still exists: storage keeps a file only as long as its link.
       There is no scheduler, so each export run clears up after all of
       them. After the answer, so the download is not kept waiting. */
    after(() => sweepExpiredExports());
  }
}
