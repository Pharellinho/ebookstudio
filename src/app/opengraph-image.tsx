import { ImageResponse } from "next/og";
import { site } from "@/lib/site";
import { SEO_TAGLINE, SHARE_IMAGE_ALT } from "@/lib/seo";

// Shared share card for every page (pages repeat it through src/lib/seo.ts,
// because a page-level openGraph replaces the root one). ImageResponse cannot
// read CSS variables, so the palette is spelled out: these are the values of
// --color-primary, --color-primary-strong, --color-surface-warm and
// --color-muted-foreground in globals.css.
const HONEY = "#d4a017";
const HONEY_STRONG = "#b8860b";
const WARM = "#faf6ef";
const MUTED = "#52525b";
const INK = "#000000";

export const alt = SHARE_IMAGE_ALT;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  // "Create once, get paid forever" → "Create once," / "get paid forever"
  const [lead, rest] = SEO_TAGLINE.split(/,\s*/);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: WARM,
          color: INK,
          padding: 64,
          border: `16px solid ${INK}`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div
            style={{
              width: 72,
              height: 72,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: HONEY,
              border: `4px solid ${INK}`,
              borderRadius: 16,
            }}
          >
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none">
              <path
                d="M4 6a2 2 0 0 1 2-2h4.5A1.5 1.5 0 0 1 12 5.5v13A1.5 1.5 0 0 0 10.5 17H6a2 2 0 0 1-2-2Z"
                fill={INK}
              />
              <path
                d="M20 6a2 2 0 0 0-2-2h-4.5A1.5 1.5 0 0 0 12 5.5v13A1.5 1.5 0 0 1 13.5 17H18a2 2 0 0 0 2-2Z"
                fill={INK}
                opacity="0.55"
              />
            </svg>
          </div>
          <div style={{ fontSize: 44, fontWeight: 800, letterSpacing: -1 }}>
            {site.name}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontSize: 84,
              fontWeight: 800,
              lineHeight: 1.02,
              letterSpacing: -3,
            }}
          >
            <div style={{ display: "flex" }}>{rest ? `${lead},` : SEO_TAGLINE}</div>
            {rest ? (
              <div style={{ display: "flex", color: HONEY_STRONG }}>{rest}</div>
            ) : null}
          </div>
          <div
            style={{
              fontSize: 30,
              color: MUTED,
              maxWidth: 920,
              lineHeight: 1.35,
            }}
          >
            One idea in. A finished ebook with its cover, ready to sell as PDF,
            EPUB and DOCX.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              background: HONEY,
              border: `3px solid ${INK}`,
              borderRadius: 999,
              padding: "14px 30px",
              fontSize: 26,
              fontWeight: 800,
            }}
          >
            Start your first book free
          </div>
          <div style={{ fontSize: 24, fontWeight: 700 }}>{site.domain}</div>
        </div>
      </div>
    ),
    { ...size },
  );
}
