import { NextResponse } from "next/server";
import { getClientIp } from "@/lib/client-ip";
import { sendWaitlistConfirmation } from "@/lib/email";
import { checkRateLimit, hashEmail, hashIp } from "@/lib/rate-limit";
import { site } from "@/lib/site";
import { joinWaitlist } from "@/lib/waitlist";

/** Max waitlist POSTs per IP per 15 minutes. */
const WAITLIST_LIMIT = 8;
const WAITLIST_WINDOW_MS = 15 * 60 * 1000;
/** Max confirmation emails per address per hour (re-signup / resend). */
const EMAIL_RESEND_LIMIT = 2;
const EMAIL_RESEND_WINDOW_MS = 60 * 60 * 1000;

function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  const isProd =
    process.env.VERCEL === "1" || process.env.NODE_ENV === "production";

  if (!origin) {
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite === "cross-site") return false;
    // In production require Origin or same-origin fetch metadata.
    if (isProd && fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site" && fetchSite !== "none") {
      return false;
    }
    return true;
  }

  const allowed = new Set(
    [
      site.url,
      `https://${site.domain}`,
      `https://www.${site.domain}`,
      ...(!isProd
        ? ["http://localhost:3000", "http://127.0.0.1:3000"]
        : []),
    ].map((value) => value.replace(/\/$/, "")),
  );

  try {
    const normalised = new URL(origin).origin;
    return allowed.has(normalised);
  } catch {
    return false;
  }
}

/* The waitlist is closed: the studio is open to everyone, and its emails
   promised a founding rate that no longer exists. Nothing on the site posts
   here any more; a stray request is told where to go instead of being
   signed up and emailed an offer we would not honour. */
const WAITLIST_CLOSED = true;

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (WAITLIST_CLOSED) {
    return NextResponse.json({ error: "waitlist_closed", signup: "/signup" }, { status: 410 });
  }

  const ip = getClientIp(request);
  const ipHash = hashIp(ip);
  const rate = await checkRateLimit(`waitlist:${ipHash}`, {
    limit: WAITLIST_LIMIT,
    windowMs: WAITLIST_WINDOW_MS,
  });

  if (!rate.ok) {
    return NextResponse.json(
      { error: "rate-limited" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSec),
          "X-RateLimit-Limit": String(WAITLIST_LIMIT),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
        },
      },
    );
  }

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid-body" }, { status: 400 });
  }

  const body = payload as {
    email?: unknown;
    consent?: unknown;
    referredBy?: unknown;
    source?: unknown;
  };

  const email = typeof body.email === "string" ? body.email : "";

  const result = await joinWaitlist({
    email,
    consent: body.consent === true,
    referredBy: typeof body.referredBy === "string" ? body.referredBy : null,
    source: typeof body.source === "string" ? body.source : null,
    ipHash,
  });

  if (!result.ok) {
    const status = result.error === "unavailable" ? 503 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }

  const normalisedEmail = email.trim().toLowerCase();

  if (result.alreadyOnList) {
    const emailRate = await checkRateLimit(
      `waitlist-resend:${hashEmail(normalisedEmail)}`,
      {
        limit: EMAIL_RESEND_LIMIT,
        windowMs: EMAIL_RESEND_WINDOW_MS,
      },
    );

    if (emailRate.ok) {
      await sendWaitlistConfirmation({
        email: normalisedEmail,
        code: result.resend.code,
        confirmToken: result.resend.confirmToken,
        position: result.resend.position,
        alreadyOnList: true,
      });
    }

    // Uniform response: never reveal membership or invite codes in JSON.
    return NextResponse.json(
      { ok: true },
      {
        headers: {
          "X-RateLimit-Limit": String(WAITLIST_LIMIT),
          "X-RateLimit-Remaining": String(rate.remaining),
          "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
        },
      },
    );
  }

  await sendWaitlistConfirmation({
    email: normalisedEmail,
    code: result.code,
    confirmToken: result.confirmToken,
    position: result.position,
    alreadyOnList: false,
  });

  // New signups also get a uniform JSON body; the confirm link is email-only.
  return NextResponse.json(
    { ok: true },
    {
      headers: {
        "X-RateLimit-Limit": String(WAITLIST_LIMIT),
        "X-RateLimit-Remaining": String(rate.remaining),
        "X-RateLimit-Reset": String(Math.ceil(rate.resetAt / 1000)),
      },
    },
  );
}
