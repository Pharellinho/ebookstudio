import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { getBookForUser, updateBook, type BookRow } from "@/lib/books";
import { COVER_AUTHOR_MAX, type CoverCandidate } from "@/lib/cover-rules";
import {
  TIMED_OUT,
  appendCoverCandidates,
  claimCoverDraw,
  coverDrawKey,
  releaseCoverDraw,
  signCoverArt,
  untilDeadline,
  uploadCoverArt,
} from "@/lib/covers";
import {
  coverBrief,
  coverDirections,
  coverPrompt,
  fallbackCoverBrief,
  generateCover,
  welcomeDirectionIndex,
  COVER_MIME,
  coverSizeFor,
} from "@/lib/generation/cover-art";
import { openaiConfigured } from "@/lib/generation/openai";
import { getFormat } from "@/lib/generation/prompts";
import { checkRateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request-origin";

type Params = { params: Promise<{ id: string }> };

/* One brief and one image, plus the wait for another request's cover (see
   below). Same ceiling as the cover runs; the work itself is cut off well
   before it, so the request always answers and always lets go of its mark. */
export const maxDuration = 300;

/* A second request for a book whose welcome cover is already being drawn
   waits for that cover, up to this long, instead of drawing another. */
const WAIT_BUDGET_MS = 150_000;
const WAIT_POLL_MS = 4_000;
/* Counted from the start of the request: past this, the draw is given up. */
const DRAW_DEADLINE_MS = 280_000;
const BRIEF_BUDGET_MS = 45_000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function welcomeOf(book: BookRow): CoverCandidate | null {
  return (book.cover_candidates ?? []).find((candidate) => candidate.welcome) ?? null;
}

async function reply(book: BookRow, candidate: CoverCandidate) {
  return NextResponse.json({
    candidate: { ...candidate, url: await signCoverArt(candidate.path) },
    chosen: book.cover_url ?? null,
    reused: true,
  });
}

/**
 * POST → { candidate, chosen }    (202 { pending: true } if another request is still drawing it)
 *
 * The welcome cover: ONE cover drawn while the chapters are being written,
 * in the direction that suits the subject's register. It needs nothing but
 * the outline, so the client fires it the moment the book exists, in a
 * request of its own — the chapters never wait for it and it never waits
 * for them. It is a gift: it does not spend one of the book's cover runs.
 * Calling it again returns the same cover instead of drawing another, and
 * that holds even while the first call is still drawing.
 */
export async function POST(request: Request, { params }: Params) {
  const startedAt = Date.now();
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  let book = await getBookForUser(id, userId);
  if (!book) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Already drawn: hand it back, free.
  const existing = welcomeOf(book);
  if (existing) return reply(book, existing);

  if (!openaiConfigured()) {
    return NextResponse.json({ error: "openai_not_configured" }, { status: 503 });
  }

  const format = getFormat(book.format_slug);
  if (!format) {
    return NextResponse.json({ error: "invalid_format" }, { status: 400 });
  }

  /* Only one request draws a book's welcome cover. The author who leaves the
     create page and comes back while it is drawing sends a second request:
     the server keeps drawing the first one after the page is gone, so the
     second waits for that cover rather than paying for a picture nobody
     would ever see. */
  const mark = coverDrawKey.welcome(book.id);
  let claimed: boolean | null;
  for (;;) {
    claimed = await claimCoverDraw(mark);
    if (claimed !== false) {
      // The first draw may have finished between our read and the claim.
      const fresh = await getBookForUser(book.id, userId);
      if (!fresh) {
        if (claimed) await releaseCoverDraw(mark);
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }
      const drawn = welcomeOf(fresh);
      if (drawn) {
        if (claimed) await releaseCoverDraw(mark);
        return reply(fresh, drawn);
      }
      book = fresh;
      break;
    }
    if (Date.now() - startedAt > WAIT_BUDGET_MS) {
      return NextResponse.json({ pending: true }, { status: 202 });
    }
    await sleep(WAIT_POLL_MS);
    const fresh = await getBookForUser(book.id, userId);
    if (!fresh) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const drawn = welcomeOf(fresh);
    if (drawn) return reply(fresh, drawn);
  }

  try {
    return await drawWelcome(book, userId, format, startedAt);
  } finally {
    if (claimed) await releaseCoverDraw(mark);
  }
}

async function drawWelcome(
  book: BookRow,
  userId: string,
  format: NonNullable<ReturnType<typeof getFormat>>,
  startedAt: number,
) {
  /* Two windows: a per-book one so a run of failures cannot draw the gift
     over and over, and a per-user one so it stays a gift. Neither touches
     the cover-run counter the studio's "Generate 3 covers" spends. */
  const perBook = await checkRateLimit(`books:cover-welcome:${book.id}`, {
    limit: 2,
    windowMs: 10 * 60 * 1000,
  });
  if (!perBook.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }
  const perUser = await checkRateLimit(`books:cover-welcome:${userId}`, {
    limit: 10,
    windowMs: 60 * 60 * 1000,
  });
  if (!perUser.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  /* Nobody has typed an author name at this point, so the signed-in name
     is drawn, and remembered so the Cover tab starts with it. A user with
     no name gets a cover without one rather than a made-up name. */
  let author = (book.cover_author ?? "").trim();
  if (!author) {
    const user = await currentUser().catch(() => null);
    author = (user?.fullName ?? user?.firstName ?? "").trim().slice(0, COVER_AUTHOR_MAX);
    if (author) await updateBook(book.id, { cover_author: author });
  }

  const title = book.title ?? book.outline?.title ?? "Untitled";

  let brief: Awaited<ReturnType<typeof coverBrief>>;
  try {
    const result = await untilDeadline(
      coverBrief({
        title,
        subtitle: book.subtitle,
        idea: book.idea,
        chapterTitles: (book.outline?.chapters ?? []).map((chapter) => chapter.title),
      }),
      BRIEF_BUDGET_MS,
    );
    if (result === TIMED_OUT) throw new Error("welcome cover brief timed out");
    brief = result;
  } catch (error) {
    console.error("welcome cover brief failed", error);
    brief = fallbackCoverBrief({ idea: book.idea, subtitle: book.subtitle });
  }

  const index = welcomeDirectionIndex(brief);
  const direction = coverDirections(brief)[index];
  const prompt = coverPrompt({
    title,
    author,
    idea: book.idea,
    format,
    brief,
    directionIndex: index,
  });

  /* Past the deadline the picture is given up: recording it later, once
     this request has already answered "failed" and let go of its mark,
     could put a second welcome cover next to one drawn by a retry. */
  let abandoned = false;
  const draw = (async () => {
    const picture = await generateCover(prompt, `welcome ${brief.register}/${direction.id}`, undefined, coverSizeFor(book.format_slug));
    if (abandoned) return null;
    const path = await uploadCoverArt(userId, book.id, picture, COVER_MIME);
    if (abandoned) return null;
    const candidate: CoverCandidate = {
      path,
      createdAt: new Date().toISOString(),
      variant: `${brief.register}/${direction.id}`,
      title,
      welcome: true,
    };
    const saved = await appendCoverCandidates(book.id, [candidate]);
    return saved ? { candidate, chosen: saved.chosen } : null;
  })();

  let drawn: Awaited<typeof draw> | typeof TIMED_OUT;
  try {
    drawn = await untilDeadline(draw, startedAt + DRAW_DEADLINE_MS - Date.now());
  } catch (error) {
    console.error("welcome cover failed", error);
    return NextResponse.json({ error: "cover_failed" }, { status: 502 });
  }
  if (drawn === TIMED_OUT) {
    abandoned = true;
    console.error("welcome cover cut off at the time limit", { book: book.id });
    return NextResponse.json({ error: "cover_failed" }, { status: 502 });
  }
  if (!drawn) {
    // The book was deleted while its cover was drawn.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json({
    candidate: { ...drawn.candidate, url: await signCoverArt(drawn.candidate.path) },
    chosen: drawn.chosen,
    reused: false,
  });
}
