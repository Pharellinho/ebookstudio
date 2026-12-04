import "server-only";
import { createHmac, timingSafeEqual } from "crypto";
import { isHandoffMark } from "@/lib/books";

/**
 * The writing run's hand-over to its next slice, when nobody is watching.
 *
 * A slice that ends with chapters still to write leaves the book waiting
 * ("next:<uuid>" in run_id) and calls its own route, server to server, with
 * no Clerk session. This token is what that call carries instead: the book,
 * its owner, the exact hand-over mark and the hop count, signed with a
 * server secret and valid for two minutes. It is single-use without any
 * storage: the next slice claims the book only while run_id still equals
 * the mark, and that claim replaces it.
 *
 * The key is derived from RATE_LIMIT_SALT (required in production, with a
 * fixed fallback for local development only), so neither an undo token
 * (raw salt) nor a print token (CLERK_SECRET_KEY) verifies here, nor the
 * reverse. The token is never logged.
 */

export const CONTINUE_HEADER = "x-scribe-continue";

export type ContinueClaims = { bookId: string; userId: string; handoff: string; hop: number };

const PURPOSE = "scribe-continue/1";
const TTL_MS = 2 * 60_000;
/* Far above any real chain (the route stops at the format's chapter count
   plus two), so a forged or looping hop count is refused here too. */
const HOP_CEILING = 64;
const MAX_TOKEN_LENGTH = 2048;

function key(): Buffer {
  const salt = process.env.RATE_LIMIT_SALT?.trim();
  if (!salt && (process.env.VERCEL === "1" || process.env.NODE_ENV === "production")) {
    throw new Error("RATE_LIMIT_SALT is required in production");
  }
  return createHmac("sha256", salt || "ebookstudio-local").update(PURPOSE).digest();
}

function sign(encoded: string): Buffer {
  return createHmac("sha256", key()).update(encoded).digest();
}

export function issueContinueToken(claims: ContinueClaims): string {
  const encoded = Buffer.from(
    JSON.stringify({
      p: PURPOSE,
      b: claims.bookId,
      u: claims.userId,
      m: claims.handoff,
      h: claims.hop,
      e: Date.now() + TTL_MS,
    }),
  ).toString("base64url");
  return `${encoded}.${sign(encoded).toString("base64url")}`;
}

/** The claims of a valid token for this book, or null. */
export function readContinueToken(token: string, bookId: string): ContinueClaims | null {
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), "base64url");
  const expected = sign(encoded);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  const { p, b, u, m, h, e } = payload as Record<string, unknown>;
  if (p !== PURPOSE || b !== bookId) return null;
  if (typeof u !== "string" || !u) return null;
  if (typeof m !== "string" || !isHandoffMark(m)) return null;
  if (typeof h !== "number" || !Number.isInteger(h) || h < 1 || h > HOP_CEILING) return null;
  if (typeof e !== "number" || !(e > Date.now())) return null;
  return { bookId, userId: u, handoff: m, hop: h };
}
