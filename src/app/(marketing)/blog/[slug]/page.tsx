import type { Metadata } from "next";
import { breadcrumbJsonLd, jsonLd, pageMetadata } from "@/lib/seo";
import { notFound } from "next/navigation";
import Link from "next/link";
import { postWordCount, posts, readingTime } from "@/lib/posts";
import { site } from "@/lib/site";
import { Cta } from "@/components/sections/cta";

export function generateStaticParams() {
  return posts.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const post = posts.find((item) => item.slug === slug);
  if (!post) return {};

  return pageMetadata({
    title: post.title,
    description: post.description,
    path: `/blog/${post.slug}`,
    type: "article",
    publishedTime: post.date,
    modifiedTime: post.updated ?? post.date,
  });
}

export default async function BlogPostPage({
  params,
}: PageProps<"/blog/[slug]">) {
  const { slug } = await params;
  const post = posts.find((item) => item.slug === slug);
  if (!post) notFound();

  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    datePublished: post.date,
    dateModified: post.updated ?? post.date,
    wordCount: postWordCount(post),
    image: `${site.url}/opengraph-image`,
    author: { "@type": "Organization", name: site.name },
    publisher: { "@type": "Organization", name: site.name },
    mainEntityOfPage: `${site.url}/blog/${post.slug}`,
  };
  const structuredData = [
    articleSchema,
    breadcrumbJsonLd([
      { name: "Home", path: "/" },
      { name: "Blog", path: "/blog" },
      { name: post.title, path: `/blog/${post.slug}` },
    ]),
  ];

  return (
    <>
      <script
        type="application/ld+json"
        suppressHydrationWarning
        dangerouslySetInnerHTML={{ __html: jsonLd(structuredData) }}
      />

      <article className="py-16 lg:py-20">
        <div className="container-page mx-auto max-w-2xl">
          <Link
            href="/blog"
            className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
          >
            ← All articles
          </Link>

          <p className="mt-8 text-sm text-muted-foreground">
            <time dateTime={post.date}>
              {new Date(post.date).toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </time>
            {" · "}
            {readingTime(post)}
          </p>

          <h1 className="mt-3 font-display text-4xl font-bold sm:text-5xl">
            {post.title}
          </h1>

          <div className="mt-8 space-y-5">
            {post.body.map((block) =>
              typeof block === "string" ? (
                <p
                  key={block.slice(0, 40)}
                  className="text-lg leading-relaxed text-muted-foreground"
                >
                  {block}
                </p>
              ) : (
                <h2
                  key={block.heading}
                  className="pt-6 font-display text-2xl font-bold text-foreground"
                >
                  {block.heading}
                </h2>
              ),
            )}
          </div>

          {post.updated && post.updated !== post.date ? (
            <p className="mt-10 text-sm text-muted-foreground">
              Last updated{" "}
              <time dateTime={post.updated}>
                {new Date(post.updated).toLocaleDateString("en-US", {
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })}
              </time>
            </p>
          ) : null}

          {post.related.length > 0 ? (
            <aside className="mt-10 rounded-2xl border border-border bg-surface p-6">
              <h2 className="font-display text-lg font-semibold">Read next</h2>
              <ul className="mt-3 space-y-2">
                {post.related.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-sm font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </aside>
          ) : null}
        </div>
      </article>

      <Cta />
    </>
  );
}
