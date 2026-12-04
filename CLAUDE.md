@AGENTS.md

# EbookStudio — working agreement

## Who you are working with

Pharell is the founder and sole operator of this project. He is **not a programmer**.
He reads French; the product UI is English. Adjust accordingly:

- Explain what you changed in plain language, in French, before showing code.
- Never assume he can spot a bug by reading a diff. If a change is risky, say so
  explicitly and tell him exactly what to click to verify it works.
- When he describes a problem in vague terms, ask for the symptom he sees on screen,
  not for stack traces.

## Hard rules

1. **Never commit or push without being asked.** Not "I'll commit this for you" —
   ask, wait for a yes.
2. **Never touch `.env.local`** or print secrets to the terminal.
3. **Never run destructive git commands** (`reset --hard`, `checkout .`, `clean -fd`,
   force push). There is a large uncommitted WIP in this repo; losing it is
   unrecoverable.
4. **Run `npm run build` before saying a change works.** `npx tsc --noEmit` is not
   enough — several classes of error only appear at build time.
5. **No fake reviews, ratings, or testimonial schema.** Ever.
6. **Read the existing code before rewriting it.** Targeted changes only. No large
   refactors unless explicitly asked.

## Project

- **Product**: EbookStudio — https://www.ebookstudioai.com (apex 308-redirects to www)
- **Repo**: github.com/Pharellinho/ebookstudio
- **Stack**: Next.js 16.3 App Router, TypeScript, Tailwind v4, Supabase (DB only,
  service-role access), Clerk (auth), Resend (email), OpenAI, deployed on Vercel
- **Launch pricing**: founding $19/mo (first 100) vs $29 public

> Next.js 16 is not the Next.js in your training data. Read the relevant guide in
> `node_modules/next/dist/docs/` before writing routing, caching, or metadata code.
> Note: `middleware` is called `proxy` in 16 — `src/middleware.ts` still works via
> Clerk, do not "fix" it unprompted.

## Structure

```
src/app/(marketing)/   public pages — indexed by Google, be careful here
src/app/(app)/         signed-in app — dashboard, books, create, studio, account, coloring
src/app/api/           route handlers
src/lib/generation/    OpenAI prompts + streaming pipeline
src/lib/books.ts       all Supabase reads/writes for books & chapters
src/lib/auth/          Clerk → Supabase profile sync
src/components/app/    app-shell components (sidebar, scribe-flow, studio-reader)
```

`src/app/(marketing)` is live in production and indexed. Breaking a page there costs
SEO ranking that took weeks to earn. Treat it as more fragile than the app.

## Design system

Honey/ochre on white — warm, editorial, deliberately **not** the purple/violet "AI
startup" cliché. Tokens live in `src/app/globals.css`:

- `--color-primary: #d4a017` (honey ochre), `--color-primary-strong: #b8860b`
- `--color-surface-warm: #faf6ef`, black foreground, black rings

Use the tokens, never hardcode hex values in components. Do not introduce new accent
colors without asking.

## Positioning

We sell **income, not software**. The angle is "this becomes an asset that earns",
not "an AI ebook generator". Current tagline: *Create once, get paid forever*.
Any marketing copy you write must hold that line. Competitor reference is getebook.ai
for UX only — never copy their visual identity.

## State of the repo (as of 4 Dec 2026)

**Live since 3 Dec 2026.** `main` = `credits-wip`, deployed to Vercel production.
Launched with `7202514`: credits system, Settings page, paid regeneration, honest
pricing, rewritten Terms/Privacy, per-page SEO metadata, format guides, expanded
blog. Deployed 4 Dec 2026: compact dashboard, "Get Pro" tier dialog, mobile
drawer menu, background book writing (below).
`landing-live` is still at the old `eb24e06`. Production database has migrations
0016–0018 (applied 3 Dec 2026); a copy of profiles/books/chapters taken just before
is in schema `backup_20261203` (drop it once the launch is confirmed stable).
Rollback: promote the previous Vercel production deployment (old code cannot run
against 0016 plan values once a Pro account exists).

Stripe LIVE keys (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) are set on Vercel,
Production only. `CLERK_WEBHOOK_SIGNING_SECRET` is NOT set yet (only needed for
`user.deleted` cleanup). Vercel Preview deployments use the PRODUCTION Supabase.
A first real live payment (Pharell's own) went through on 3 Dec 2026.

**Credits model.** Plans are `free` | `pro`. Pro is one plan sold in
six monthly tiers (`CREDIT_TIERS` in `src/lib/billing/plans.ts`: $29/300 … $99/2000).
Every paid period RESETS the balance to the tier (no rollover). Upgrades are
immediate and prorated (money and credits on the same clock); no self-serve
downgrade. The free account gets one ebook, once (`free_book_used`). Every
credit movement goes through the SQL functions of
`supabase/migrations/0016_credits.sql` with a unique `op_key` (idempotent).
Book prices live with each format in `src/lib/content.ts`. Validated by Pharell
on 2 Dec 2026: cover run (3 covers) 15 credits, coloring book 40, single-chapter
regeneration 5; whole-book regeneration at getebook's prices (lead magnet 13,
research report 15, how-to 18, workbook 18, course 23, novel 30). A measured
OpenAI cost test (~$5) to re-check these margins is postponed, not cancelled.

**Background writing (4 Dec 2026).** A book keeps writing after the author
leaves the page. `POST /api/books/[id]/generate` writes at most 3 chapters per
call inside `after()`, then hands the book over (`run_id = "next:<uuid>"`) and
calls itself with a signed `PUT` (`src/lib/generation/continue-token.ts`, HMAC
from `RATE_LIMIT_SALT`, which must exist in Production; `src/middleware.ts`
lets that PUT through Clerk). Only production chains (`VERCEL_ENV=production`,
to `site.url`); elsewhere, and if a chain breaks, the book continues when the
author opens it or the dashboard. Stop writes a lasting `cancel:` mark, and
automatic claims (`auto: true`) are refused after it. Credits are charged once,
at `POST /api/books`; generate never charges. Rules: `writingWanted` /
`writingStalled` in `src/lib/books.ts`.

**Shipped 3 Dec 2026:** migrations 0016–0018 applied to production before the code.

**Known environment facts.**
- Two Supabase projects. Production: `ekfudzlkvozrhibkmxox`. Test:
  `ftiuahcdatcdknrqpoav` ("ebookstudio-dev", created 12 Nov 2026, migrations
  0001–0017 applied, free plan). `npm run dev` uses the TEST project through
  `.env.development.local` (git-ignored; overrides `.env.local` in dev only).
  `npm run build` / `npm start` still read `.env.local` = PRODUCTION database.
  Clerk differs too (dev `pk_test`, prod `pk_live`), so the same email has two
  Clerk ids; with separate databases they no longer collide.
- Both Supabase projects are on the FREE plan, which pauses a project after about
  a week without activity. A paused production project breaks sign-in and the
  whole signed-in app while the public pages still load. On 2 Dec 2026 both were
  found paused (status INACTIVE).
- Stripe keys are empty locally and absent on Vercel production.
- Working folder since 2 Dec 2026: `~/Programmation/EbookAI` (outside iCloud).
  The previous folder `~/Desktop/EbookAI` moved into iCloud Drive
  (`iCloud Drive/Desktop/EbookAI`) when Desktop sync changed; it holds the same
  uncommitted work as of 12 Nov 2026 and is kept untouched as a backup. Do not
  work in it: iCloud creates `* 2` duplicates (including inside `.git`).
- Older copy: `iCloud Drive/Desktop/EbookAI-copie-20sept` (the nested folder).

## Verifying work

Before telling Pharell something is done:

```bash
npm run build          # must pass
npm run dev            # then check the actual page in the browser
```

For anything touching `(marketing)`, confirm `/`, `/pricing`, `/ebook-types`,
`/sitemap.xml` and `/robots.txt` still render.
