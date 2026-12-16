const domain = "ebookstudioai.com";
/** Canonical host — Vercel redirects apex → www; keep sitemap/canonicals on www. */
const canonicalOrigin = `https://www.${domain}`;

function resolveSiteUrl() {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  const isLocal =
    !configured || /localhost|127\.0\.0\.1/i.test(configured);

  if (configured && !isLocal) {
    // Normalize apex → www so sitemap/OG don't fight the live 308 redirect.
    // Ignore placeholder/invalid values like the literal "NEXT_PUBLIC_SITE_URL".
    try {
      const url = new URL(configured);
      if (url.protocol === "http:" || url.protocol === "https:") {
        if (url.hostname === domain) {
          url.hostname = `www.${domain}`;
        }
        return url.origin;
      }
    } catch {
      // fall through to production / local defaults
    }
  }

  // Never put localhost into production emails / OG / canonicals.
  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
    return canonicalOrigin;
  }

  return configured && isLocal ? configured : "http://localhost:3000";
}

export const site = {
  name: "EbookStudio",
  /** Other names people type for the brand. Sent to Google as alternateName,
      so it can tell this site apart from other "ebook studio" products. */
  alternateNames: ["EbookStudio AI", "ebookstudioai"],
  domain,
  url: resolveSiteUrl(),
  /** The public slogan, as validated by Pharell. One slogan site-wide. */
  tagline: "Create once, get paid forever",
  description:
    "EbookStudio turns one idea into a full manuscript, a designed cover and store-ready PDF, EPUB and DOCX files, with commercial rights included. $29/mo, cancel anytime.",
  twitter: "@ebookstudioai",
  contactEmail: "hello@ebookstudioai.com",
} as const;

export const pricing = {
  monthlyPrice: 29,
  monthlyCredits: 300,
} as const;

export const nav = {
  product: [
    { label: "How it works", href: "/#how-it-works" },
    { label: "Ebook types", href: "/ebook-types" },
    { label: "Pricing", href: "/pricing" },
  ],
  useCases: [
    { label: "For self-publishing authors", href: "/for-authors" },
    { label: "For course creators", href: "/for-course-creators" },
  ],
  resources: [
    { label: "Free tools for authors", href: "/tools" },
    { label: "Blog", href: "/blog" },
  ],
  legal: [
    { label: "Privacy", href: "/privacy" },
    { label: "Terms", href: "/terms" },
  ],
} as const;
