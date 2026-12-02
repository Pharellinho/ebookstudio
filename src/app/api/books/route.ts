import { NextResponse } from "next/server";
import { IDEA_MAX_LENGTH } from "@/lib/idea-handoff";
import { auth } from "@clerk/nextjs/server";
import { randomUUID } from "crypto";
import { createBook, getBookByRequest } from "@/lib/books";
import { creditsForNewBook, planAllowsColoring } from "@/lib/billing/plans";
import {
  claimFreeBook,
  freeBookClaimedAt,
  paidBookWasDeleted,
  spentAt,
  refundCredits,
  releaseFreeBook,
  sealFreeBook,
  spendCredits,
} from "@/lib/billing/credits";
import type { BookRow } from "@/lib/books";
import { parseOutline, subtitleFor } from "@/lib/outline";
import { parseColoringSettings } from "@/lib/coloring";
import { COVER_AUTHOR_MAX } from "@/lib/cover-rules";
import {
  getFormat,

} from "@/lib/generation/prompts";
import { ensureProfile } from "@/lib/auth/profile";
import { currentUser } from "@clerk/nextjs/server";
import { checkRateLimit, hashIp } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/client-ip";
import { originAllowed } from "@/lib/request-origin";

const CREATE_LIMIT = 20;
const CREATE_WINDOW_MS = 60 * 60 * 1000;



/* Control characters (NUL above all) make the database refuse the insert
   after the payment went through; they are never part of a real idea. */
function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

const MAX_TITLE = 300;

/* Longer than any create request can live: a twin younger than this may
   still be making its book, so its payment is not treated as orphaned. */
const TWIN_LIFETIME_MS = 2 * 60 * 1000;

/* A twin request (double click, retry) with the same id is making the book
   right now: wait for its row instead of making or charging a second one. */
async function waitForTwin(userId: string, requestId: string): Promise<BookRow | null> {
  for (let tries = 0; tries < 6; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const twin = await getBookByRequest(userId, requestId);
    if (twin) return twin;
  }
  return null;
}

function bookReply(book: BookRow, balance: number) {
  return NextResponse.json({
    ok: true,
    book: { id: book.id, idea: book.idea, formatSlug: book.format_slug, status: book.status },
    balance,
  });
}

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const user = await currentUser();
  const email =
    user?.primaryEmailAddress?.emailAddress ??
    user?.emailAddresses[0]?.emailAddress;
  if (!email || !user) {
    return NextResponse.json({ error: "email_required" }, { status: 400 });
  }

  const profile = await ensureProfile({
    clerkUserId: userId,
    email,
    displayName: user.fullName ?? user.firstName ?? null,
    imageUrl: user.imageUrl ?? null,
  });
  if (!profile) {
    return NextResponse.json({ error: "profile_unavailable" }, { status: 503 });
  }

  const ipHash = hashIp(getClientIp(request));
  const rate = await checkRateLimit(`books:create:${userId}:${ipHash}`, {
    limit: CREATE_LIMIT,
    windowMs: CREATE_WINDOW_MS,
  });
  if (!rate.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const idea =
    typeof body === "object" &&
    body &&
    "idea" in body &&
    typeof (body as { idea: unknown }).idea === "string"
      ? clean((body as { idea: string }).idea)
      : "";
  const formatSlug =
    typeof body === "object" &&
    body &&
    "formatSlug" in body &&
    typeof (body as { formatSlug: unknown }).formatSlug === "string"
      ? (body as { formatSlug: string }).formatSlug.trim()
      : "";

  if (idea.length < 8 || idea.length > IDEA_MAX_LENGTH) {
    return NextResponse.json({ error: "invalid_idea" }, { status: 400 });
  }
  if (!getFormat(formatSlug)) {
    return NextResponse.json({ error: "invalid_format" }, { status: 400 });
  }

  const title =
    typeof body === "object" &&
    body &&
    "title" in body &&
    typeof (body as { title: unknown }).title === "string"
      ? clean((body as { title: string }).title)
      : null;
  const subtitle =
    typeof body === "object" &&
    body &&
    "subtitle" in body &&
    typeof (body as { subtitle: unknown }).subtitle === "string"
      ? clean((body as { subtitle: string }).subtitle)
      : null;
  const authorRaw =
    typeof body === "object" && body && "author" in body && typeof (body as { author: unknown }).author === "string"
      ? clean((body as { author: string }).author)
      : "";
  if ((title?.length ?? 0) > MAX_TITLE || (subtitle?.length ?? 0) > MAX_TITLE) {
    return NextResponse.json({ error: "invalid_title" }, { status: 400 });
  }
  if (authorRaw.length > COVER_AUTHOR_MAX) {
    return NextResponse.json({ error: "invalid_author" }, { status: 400 });
  }
  /* Held to the format's own chapter range: the credits charged are the
     format's price, so a lead magnet cannot be sent a novel's outline. */
  const outline = parseOutline(
    typeof body === "object" && body && "outline" in body
      ? (body as { outline: unknown }).outline
      : null,
    formatSlug,
  );
  if (outline === "invalid") {
    return NextResponse.json({ error: "invalid_outline" }, { status: 400 });
  }
  /* One subtitle per book: the book's and its outline's are the same (the
     writing run copies the outline's onto the book), and never the title or
     a piece of it again. */
  const bookSubtitle =
    subtitleFor(outline?.title ?? title ?? "", subtitle ?? outline?.subtitle ?? "") || null;
  const bookOutline = outline ? { ...outline, subtitle: bookSubtitle ?? "" } : null;
  const settings = parseColoringSettings(
    typeof body === "object" && body && "settings" in body ? (body as { settings: unknown }).settings : null,
  );
  if (settings === "invalid") {
    return NextResponse.json({ error: "invalid_settings" }, { status: 400 });
  }

  /* The client names this creation; the same name twice (double click,
     retry after a network cut) is the same book, created and paid once. */
  const rawRequest =
    typeof body === "object" && body && "requestId" in body ? (body as { requestId: unknown }).requestId : null;
  const requestId =
    typeof rawRequest === "string" && /^[A-Za-z0-9-]{8,80}$/.test(rawRequest) ? rawRequest : randomUUID();

  const earlier = await getBookByRequest(userId, requestId);
  if (earlier) {
    return NextResponse.json({
      ok: true,
      book: { id: earlier.id, idea: earlier.idea, formatSlug: earlier.format_slug, status: earlier.status },
      balance: profile.billing.creditsBalance,
    });
  }

  /* Who pays for this book:
     - the coloring studio is Pro only, paid in credits;
     - on Pro, every ebook is paid in credits, at the format's price;
     - on Free, the account's one free ebook, once, ever (deleting it does
       not give it back). */
  const plan = profile.billing.plan;
  if (formatSlug === "coloring-book" && !planAllowsColoring(plan)) {
    return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
  }

  const cost = plan === "pro" ? creditsForNewBook(formatSlug) : 0;
  if (cost === null) {
    return NextResponse.json({ error: "invalid_format" }, { status: 400 });
  }
  const creditOp = `book:${userId}:${requestId}`;
  let freeClaimed = false;
  let balance = profile.billing.creditsBalance;

  if (plan === "pro") {
    const spent = await spendCredits({
      userId,
      amount: cost,
      op: creditOp,
      reason: "book_created",
      meta: { format: formatSlug, request: requestId },
    });
    if (!spent.ok && spent.replayed) {
      // This request id was refunded: it is used up, the page must send a new one.
      return NextResponse.json({ error: "request_spent" }, { status: 409 });
    }
    if (!spent.ok) {
      return NextResponse.json(
        { error: "insufficient_credits", cost, balance: spent.balance },
        { status: 402 },
      );
    }
    /* Already paid under this id: a twin request is creating the book, the
       book was made and later deleted, or the request that paid died before
       making it. */
    if (spent.replayed) {
      const twin = await waitForTwin(userId, requestId);
      if (twin) return bookReply(twin, spent.balance);
      // Deleted with something made: the payment stays used.
      if (await paidBookWasDeleted(creditOp)) {
        return NextResponse.json({ error: "request_spent" }, { status: 409 });
      }
      /* The request that paid may still be working (a slow database):
         until it has outlived any request, keep this id and ask for a retry. */
      const paidAt = await spentAt(creditOp);
      if (paidAt !== null && Date.now() - paidAt < TWIN_LIFETIME_MS) {
        return NextResponse.json({ error: "creating" }, { status: 409 });
      }
      // Paid, never made: give it back; only then may the page use a new id.
      try {
        await refundCredits(userId, creditOp, "book_not_created");
      } catch (error) {
        console.error("orphan refund failed", error);
        return NextResponse.json({ error: "retry_same" }, { status: 503 });
      }
      return NextResponse.json({ error: "request_spent" }, { status: 409 });
    }
    balance = spent.balance;
  } else {
    const claim = await claimFreeBook(userId, requestId);
    if (claim === "used") {
      return NextResponse.json({ error: "upgrade_required" }, { status: 402 });
    }
    if (claim === "held") {
      // A twin of this request holds the free book: never a second one.
      const twin = await waitForTwin(userId, requestId);
      if (twin) return bookReply(twin, 0);
      const claimedAt = await freeBookClaimedAt(userId);
      if (claimedAt !== null && Date.now() - claimedAt < TWIN_LIFETIME_MS) {
        return NextResponse.json({ error: "creating" }, { status: 409 });
      }
      // The request that claimed it died before making the book.
      try {
        await releaseFreeBook(userId, requestId);
      } catch (error) {
        console.error("free book release failed", error);
        return NextResponse.json({ error: "retry_same" }, { status: 503 });
      }
      return NextResponse.json({ error: "request_spent" }, { status: 409 });
    }
    freeClaimed = true;
  }

  try {
    const book = await createBook({
      userId,
      idea,
      formatSlug,
      title,
      subtitle: bookSubtitle,
      outline: bookOutline,
      coverAuthor: authorRaw || null,
      settings,
      status: "draft",
      requestId,
      creditOp: plan === "pro" ? creditOp : null,
      creditsCharged: cost,
    });
    if (freeClaimed) await sealFreeBook(userId, requestId);
    return NextResponse.json({
      ok: true,
      book: {
        id: book.id,
        idea: book.idea,
        formatSlug: book.format_slug,
        status: book.status,
      },
      balance,
    });
  } catch (error) {
    /* Two copies of the same request raced: the other one made the book. */
    if ((error as { code?: string }).code === "23505") {
      const made = await getBookByRequest(userId, requestId);
      if (made) {
        return NextResponse.json({
          ok: true,
          book: { id: made.id, idea: made.idea, formatSlug: made.format_slug, status: made.status },
          balance,
        });
      }
    }
    console.error("create book failed", error);
    /* Nothing was made: give back what this request took. Only once that
       worked may the page start over with a new id; otherwise it keeps this
       one, and its retry repairs the payment through the replay path. */
    try {
      if (plan === "pro") await refundCredits(userId, creditOp, "book_not_created");
      if (freeClaimed) await releaseFreeBook(userId, requestId);
    } catch (giveBackError) {
      console.error("create failed and give-back failed", giveBackError);
      return NextResponse.json({ error: "retry_same" }, { status: 503 });
    }
    return NextResponse.json({ error: "create_failed" }, { status: 500 });
  }
}
