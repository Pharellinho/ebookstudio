// Lists the books whose chapters print fields to fill in, speak to the
// author or sell with codes and deadlines (docs/book-quality/correctif-trous-a-remplir.md,
// section 4), with the same check the generation now runs
// (src/lib/sectors/shared/checks.ts).
//
// Read only: `select`s on `books` and `chapters`, nothing else, nothing
// written anywhere. It prints book ids, formats, dates, chapter numbers and
// what was found: never a key, a URL, an email or a book's text.
//
// One database per run, the one the env file points at:
//
//   node --env-file=.env.local scripts/find-placeholders.mjs              (production)
//   node --env-file=.env.development.local scripts/find-placeholders.mjs  (test)

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

/* Node warns that it strips the types of checks.ts: true and harmless. */
process.removeAllListeners("warning");
process.on("warning", (warning) => {
  if (warning.code !== "MODULE_TYPELESS_PACKAGE_JSON" && warning.name !== "ExperimentalWarning") console.warn(warning);
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { findPlaceholders } = await import(pathToFileURL(path.join(ROOT, "src/lib/sectors/shared/checks.ts")).href);

/* The two projects by name, never by address (CLAUDE.md). */
const PROJECTS = { ekfudzlkvozrhibkmxox: "PRODUCTION", ftiuahcdatcdknrqpoav: "TEST" };
const PAGE = 500;

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!url || !key) {
  fail("Database settings not found. Run it with: node --env-file=.env.local scripts/find-placeholders.mjs");
}
const project = Object.entries(PROJECTS).find(([ref]) => url.includes(ref))?.[1] ?? "UNKNOWN PROJECT";
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/* Every row of a select, a page at a time. */
async function all(table, columns, filter = (query) => query) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter(db.from(table).select(columns)).range(from, from + PAGE - 1);
    if (error) fail(`Could not read ${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/* The coloring book's chapters describe drawings, not text for a reader. */
const books = (await all("books", "id, format_slug, idea, title, created_at")).filter(
  (book) => book.format_slug !== "coloring-book",
);
const byId = new Map(books.map((book) => [book.id, book]));
const chapters = (await all("chapters", "book_id, position, body", (query) => query.order("book_id").order("position"))).filter(
  (chapter) => byId.has(chapter.book_id) && chapter.body?.trim(),
);

const found = [];
for (const chapter of chapters) {
  const book = byId.get(chapter.book_id);
  const problems = findPlaceholders(chapter.body, { subject: `${book.idea ?? ""}\n${book.title ?? ""}` });
  if (problems.length > 0) found.push({ book, chapter, problems });
}

console.log(`\nDatabase: ${project} · ${books.length} books, ${chapters.length} written chapters checked.\n`);
if (found.length === 0) {
  console.log("✓ No chapter with fields to fill in, words to the author, codes or deadlines.\n");
  process.exit(0);
}

const touched = new Map();
for (const item of found) {
  const list = touched.get(item.book.id) ?? [];
  list.push(item);
  touched.set(item.book.id, list);
}
console.log(`✗ ${found.length} chapter(s) in ${touched.size} book(s):\n`);
for (const [id, items] of touched) {
  const book = items[0].book;
  console.log(`${id} · ${book.format_slug} · created ${String(book.created_at).slice(0, 10)}`);
  for (const { chapter, problems } of items) {
    const shown = [...new Set(problems.map((problem) => problem.text))];
    const list = shown.slice(0, 10).join(" · ") + (shown.length > 10 ? ` · and ${shown.length - 10} more` : "");
    console.log(`  chapter ${chapter.position + 1}: ${list}`);
  }
  console.log("");
}
