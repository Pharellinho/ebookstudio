import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { ClerkProvider } from "@clerk/nextjs";
import { Caveat, DM_Sans, Source_Serif_4, Space_Grotesk } from "next/font/google";
import { site } from "@/lib/site";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, jsonLd } from "@/lib/seo";
import "./globals.css";

const dmSans = DM_Sans({
  variable: "--font-dm-sans",
  subsets: ["latin"],
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
  display: "swap",
});

const sourceSerif = Source_Serif_4({
  variable: "--font-serif",
  subsets: ["latin"],
  display: "swap",
});

/* Handwritten accents only (the doodle labels); never body copy. Loaded
   as the variable font (400 to 700, 500 and 600 included): since
   16 December 2026 Google answers a request for fixed weights with font
   addresses Next cannot read, and a build without cached fonts fails. */
const caveat = Caveat({
  variable: "--font-caveat",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: DEFAULT_TITLE,
    template: `%s | ${site.name}`,
  },
  description: DEFAULT_DESCRIPTION,
  applicationName: site.name,
  keywords: [
    "AI ebook generator",
    "create ebook with AI",
    "KDP ebook maker",
    "AI book writer",
    "lead magnet generator",
    "coloring book generator",
  ],
  // Pages that set their own openGraph/twitter (src/lib/seo.ts pageMetadata)
  // replace these whole objects, image included, so the helper repeats it.
  openGraph: {
    type: "website",
    siteName: site.name,
    url: "/",
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    site: site.twitter,
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
  },
  robots: { index: true, follow: true },
  icons: {
    icon: [{ url: "/icon", type: "image/png", sizes: "48x48" }],
    apple: [{ url: "/apple-icon", type: "image/png", sizes: "180x180" }],
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: site.name,
      alternateName: site.alternateNames,
      url: site.url,
      logo: `${site.url}/apple-icon`,
      description: DEFAULT_DESCRIPTION,
      email: site.contactEmail,
    },
    {
      // No SearchAction: the site has no search page for it to point to.
      "@type": "WebSite",
      name: site.name,
      alternateName: site.alternateNames,
      url: site.url,
      description: DEFAULT_DESCRIPTION,
      publisher: { "@type": "Organization", name: site.name },
    },
  ],
};

/* Runs before the page paints. Clerk keeps a readable `__client_uat`
   cookie (0 when signed out, a timestamp when signed in; with a suffixed
   copy per app). When it says signed in, <html> gets data-auth="in" and the
   public header shows "Open studio" from the first frame, instead of a flash
   of "Log in" while static HTML waits for Clerk. AuthStateSync, in the
   marketing layout, corrects it from Clerk itself once Clerk has loaded.
   It only reads the cookie, never writes it. */
const AUTH_HINT_SCRIPT = `(function(){try{var c=document.cookie;var v=c.match(/(?:^|; *)__client_uat_[^=;]+=[0-9]+/g)||c.match(/(?:^|; *)__client_uat=[0-9]+/g)||[];if(v.some(function(x){return /=[1-9]/.test(x)}))document.documentElement.setAttribute("data-auth","in")}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <ClerkProvider
      signInUrl="/login"
      signUpUrl="/signup"
      signInFallbackRedirectUrl="/dashboard"
      signUpFallbackRedirectUrl="/create"
      afterSignOutUrl="/"
      appearance={{
        variables: {
          colorPrimary: "#d4a017",
        },
      }}
    >
      <html
        lang="en"
        className={`${dmSans.variable} ${spaceGrotesk.variable} ${sourceSerif.variable} ${caveat.variable} h-full`}
        // data-auth is set by AUTH_HINT_SCRIPT before React hydrates.
        suppressHydrationWarning
      >
        <body className="min-h-dvh bg-background text-foreground">
          <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: AUTH_HINT_SCRIPT }} />
          <script
            type="application/ld+json"
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }}
          />
          {children}
          <Analytics />
        </body>
      </html>
    </ClerkProvider>
  );
}
