import type { Metadata } from "next";
import { pricing, site } from "@/lib/site";

/**
 * Shared SEO helpers for the public pages.
 *
 * Why this exists: Next.js merges `metadata` SHALLOWLY between segments, and
 * the file-based `opengraph-image` / `twitter-image` of the root segment are
 * only attached at the root. A page that sets its own `openGraph` therefore
 * loses the shared image unless it lists it again. `pageMetadata` always
 * does, so every page keeps the branded share card.
 */

/** The public slogan, as validated by Pharell (kept in src/lib/site.ts). */
export const SEO_TAGLINE = site.tagline;

/** Default title of the site (home page, and any page without its own). */
export const DEFAULT_TITLE = `${site.name}: ${SEO_TAGLINE}`;

/** Default description: what it is, and that the first book is free. */
export const DEFAULT_DESCRIPTION = `Turn one idea into an ebook you can sell: full manuscript, designed cover, PDF, EPUB and DOCX files. Write your first book free. Pro from $${pricing.monthlyPrice}/mo.`;

/** Alt text of the shared share card (opengraph-image.tsx / twitter-image.tsx). */
export const SHARE_IMAGE_ALT = `${site.name}: ${SEO_TAGLINE}. Start your first book free.`;

const shareImageSize = { width: 1200, height: 630 } as const;

/** The root share card, resolved against `metadataBase` by Next.js. */
export const OG_IMAGE = {
  url: "/opengraph-image",
  ...shareImageSize,
  alt: SHARE_IMAGE_ALT,
  type: "image/png",
} as const;

export const TWITTER_IMAGE = {
  url: "/twitter-image",
  ...shareImageSize,
  alt: SHARE_IMAGE_ALT,
  type: "image/png",
} as const;

/** Visible `<title>` budget, brand suffix included. */
const TITLE_LIMIT = 60;
const BRAND_SUFFIX = ` | ${site.name}`;

type PageSeo = {
  /** Page title without the brand; the " | EbookStudio" suffix is added when it fits. */
  title: string;
  description: string;
  /** Path starting with "/", e.g. "/pricing". Used for canonical and og:url. */
  path: string;
  /** Use the title as given, with no brand suffix. */
  absoluteTitle?: boolean;
  type?: "website" | "article";
  /** Articles only, ISO date. */
  publishedTime?: string;
  modifiedTime?: string;
};

/**
 * Title, description, canonical, Open Graph and Twitter for one public page,
 * with the shared share image included explicitly.
 */
export function pageMetadata({
  title,
  description,
  path,
  absoluteTitle = false,
  type = "website",
  publishedTime,
  modifiedTime,
}: PageSeo): Metadata {
  // Long titles (blog posts) drop the brand rather than get cut by Google.
  const fullTitle =
    absoluteTitle || title.length + BRAND_SUFFIX.length > TITLE_LIMIT
      ? title
      : `${title}${BRAND_SUFFIX}`;

  const openGraph: NonNullable<Metadata["openGraph"]> =
    type === "article"
      ? {
          type: "article",
          siteName: site.name,
          url: path,
          title: fullTitle,
          description,
          images: [OG_IMAGE],
          publishedTime,
          modifiedTime: modifiedTime ?? publishedTime,
          authors: [site.name],
        }
      : {
          type: "website",
          siteName: site.name,
          url: path,
          title: fullTitle,
          description,
          images: [OG_IMAGE],
        };

  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical: path },
    openGraph,
    twitter: {
      card: "summary_large_image",
      site: site.twitter,
      title: fullTitle,
      description,
      images: [TWITTER_IMAGE],
    },
  };
}

/** Pages that must stay out of search results (login, signup, welcome, 404). */
export const NOINDEX: Metadata["robots"] = { index: false, follow: true };

/* ── Format pages: titles carrying the words people search for ─────────── */

const FORMAT_TITLES: Record<string, string> = {
  "lead-magnet": "AI Lead Magnet Ebook Generator",
  "research-report": "AI Research Report Generator",
  "how-to-guide": "AI How-To Guide Generator",
  "interactive-workbook": "AI Workbook Generator: Printable Workbooks",
  "course-companion": "AI Course Companion Ebook Generator",
  "fiction-novel": "AI Novel Writer: Generate a Full Fiction Book",
  "coloring-book": "AI Coloring Book Generator for Amazon KDP",
};

export function formatSeoTitle(slug: string, name: string): string {
  return FORMAT_TITLES[slug] ?? `AI ${name} Generator`;
}

/* ── Structured data ───────────────────────────────────────────────────── */

/** JSON for a `<script type="application/ld+json">`, with `<` escaped (Next.js JSON-LD guide). */
export function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** BreadcrumbList for a page two or three levels deep. */
export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: `${site.url}${item.path}`,
    })),
  };
}
