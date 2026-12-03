import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

/*
 * Crawlers skip the signed-in app and the API. /login, /signup and /welcome
 * are NOT blocked here on purpose: they carry a noindex tag, and a crawler
 * blocked by robots.txt never sees that tag (the URL can then still be
 * indexed from links, without content).
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/create",
          "/dashboard",
          "/books",
          "/coloring",
          "/studio",
          "/account",
          "/upgrade",
          "/print/",
          "/dev",
          "/api/",
        ],
      },
    ],
    sitemap: `${site.url}/sitemap.xml`,
  };
}
