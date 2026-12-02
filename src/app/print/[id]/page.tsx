import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { Noto_Emoji, Noto_Sans_Math, Noto_Sans_Symbols_2 } from "next/font/google";
import { notFound } from "next/navigation";
import { PrintBook } from "@/components/book/print-book";
import { getBookForUser, listChapters } from "@/lib/books";
import { resolveTheme } from "@/lib/book-design";
import { signCoverArt } from "@/lib/covers";
import { readPrintToken } from "@/lib/export/print-token";

export const metadata: Metadata = {
  title: "Print",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/print/[id]">;

/* The book's faces carry only their Latin subset, and the Chromium that
   prints the PDFs on Vercel has one system font (Open Sans) with no arrows,
   check marks, ballot boxes, stars or emoji: those printed as empty boxes
   while the Preview, on a computer full of fonts, showed them. These faces
   are the fallback for exactly those characters, served by the app itself
   and fetched by the browser only when the book uses one of them. */
const symbols = Noto_Sans_Symbols_2({
  weight: "400",
  preload: false,
  adjustFontFallback: false,
  variable: "--font-print-symbols",
});
const math = Noto_Sans_Math({ weight: "400", adjustFontFallback: false, variable: "--font-print-math" });
const emoji = Noto_Emoji({ weight: "400", preload: false, adjustFontFallback: false, variable: "--font-print-emoji" });

const FALLBACKS = "var(--font-print-symbols), var(--font-print-math), var(--font-print-emoji)";

/* The book's own stacks (globals.css), with the fallbacks slotted in
   before the generic families. */
const PRINT_FONTS = {
  "--font-book": `var(--font-serif), ${FALLBACKS}, ui-serif, Georgia, serif`,
  "--font-sans": `var(--font-dm-sans), ${FALLBACKS}, ui-sans-serif, system-ui, sans-serif`,
  "--font-display": `var(--font-space-grotesk), ${FALLBACKS}, ui-sans-serif, system-ui, sans-serif`,
} as CSSProperties;

/**
 * The page the PDF export photographs. No session here: it opens only with
 * a signed, short-lived token that names one book for one user, minted by
 * the export route a moment earlier. Everything else is "not found".
 */
export default async function PrintPage({ params, searchParams }: Props) {
  const { id } = await params;
  const query = await searchParams;
  const raw = typeof query.t === "string" ? query.t : "";
  const variant = query.variant === "print" ? "print" : "digital";
  const token = raw ? readPrintToken(raw) : null;
  if (!token || token.bookId !== id) notFound();

  const book = await getBookForUser(token.bookId, token.userId);
  if (!book) notFound();

  const chapters = await listChapters(book.id);
  const { design, theme } = resolveTheme(book.format_slug, book.theme, book.id);
  const chosen = (book.cover_candidates ?? []).find((candidate) => candidate.path === book.cover_url) ?? null;

  /* Same chapters as the EPUB and DOCX (bookDocumentFrom): finished, and
     not emptied by the author. */
  const written = chapters.filter((chapter) => chapter.status === "ready" && chapter.body.trim());

  return (
    <div className={`${symbols.variable} ${math.variable} ${emoji.variable}`} style={PRINT_FONTS}>
      <PrintBook
        variant={variant}
        bookTitle={book.title ?? "Untitled book"}
        subtitle={book.subtitle}
        author={book.cover_author ?? ""}
        coverUrl={chosen ? await signCoverArt(chosen.path) : null}
        design={design}
        theme={theme}
        chapters={written.map((chapter) => ({ id: chapter.id, title: chapter.title, markdown: chapter.body }))}
      />
    </div>
  );
}
