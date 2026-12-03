import type { MetadataRoute } from "next";
import { formats } from "@/lib/content";
import { posts } from "@/lib/posts";
import { site } from "@/lib/site";

/*
 * lastModified is a real date per page, not the build time: Google only
 * trusts <lastmod> when it changes with the content. Bump the date of a page
 * (or RELEASE) when its content really changes.
 *
 * Only public, indexable pages belong here. /login, /signup and /welcome are
 * noindex and stay out, like every signed-in route.
 */

/** Credits, Free plan and new copy went live across the site on this date. */
const RELEASE = "2026-12-03";
/** The two calculators and their hub: titles and descriptions rewritten on this date. */
const TOOLS = "2026-12-03";

const latestPost = posts.reduce(
  (latest, post) => {
    const changed = post.updated ?? post.date;
    return changed > latest ? changed : latest;
  },
  "1970-01-01",
);

const routes: Array<{
  path: string;
  lastModified: string;
  priority: number;
  changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"];
}> = [
  { path: "/", lastModified: RELEASE, priority: 1, changeFrequency: "weekly" },
  { path: "/pricing", lastModified: RELEASE, priority: 0.9, changeFrequency: "monthly" },
  { path: "/ebook-types", lastModified: RELEASE, priority: 0.8, changeFrequency: "monthly" },
  { path: "/for-authors", lastModified: RELEASE, priority: 0.8, changeFrequency: "monthly" },
  { path: "/for-course-creators", lastModified: RELEASE, priority: 0.8, changeFrequency: "monthly" },
  { path: "/tools", lastModified: TOOLS, priority: 0.7, changeFrequency: "monthly" },
  { path: "/tools/kdp-royalty-calculator", lastModified: TOOLS, priority: 0.7, changeFrequency: "monthly" },
  { path: "/tools/word-count-to-pages", lastModified: TOOLS, priority: 0.7, changeFrequency: "monthly" },
  { path: "/blog", lastModified: latestPost, priority: 0.7, changeFrequency: "weekly" },
  { path: "/privacy", lastModified: RELEASE, priority: 0.3, changeFrequency: "yearly" },
  { path: "/terms", lastModified: RELEASE, priority: 0.3, changeFrequency: "yearly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...routes.map((route) => ({
      url: `${site.url}${route.path}`,
      lastModified: new Date(route.lastModified),
      changeFrequency: route.changeFrequency,
      priority: route.priority,
    })),
    ...formats.map((format) => ({
      url: `${site.url}/ebook-types/${format.slug}`,
      lastModified: new Date(RELEASE),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...posts.map((post) => ({
      url: `${site.url}/blog/${post.slug}`,
      lastModified: new Date(post.updated ?? post.date),
      changeFrequency: "yearly" as const,
      priority: 0.6,
    })),
  ];
}
