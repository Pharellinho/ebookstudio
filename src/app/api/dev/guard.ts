import "server-only";
import { realpathSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

/**
 * The gate every dev bench goes through first.
 *
 * `next dev` listens on every network interface, so these routes are
 * reachable by anyone on the same Wi-Fi while the dev server runs. A
 * signed-in session alone is not enough: anyone can create their own user
 * on the Clerk test instance (its key is public in the page) and send that
 * session's token, then spend OpenAI money or read the benches' output in
 * the temp folders. So: 404 outside `next dev`, 401 without a session, and
 * 403 unless the user id is listed in DEV_BENCH_USER_IDS (comma-separated,
 * in .env.local). Nobody is listed by default, so the benches stay shut
 * until the owner opens them to their own account.
 */
export async function devGate(): Promise<{ userId: string } | NextResponse> {
  if (process.env.NODE_ENV !== "development") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const allowed = (process.env.DEV_BENCH_USER_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (!allowed.includes(userId)) {
    // The id shown is the caller's own, so it tells a stranger nothing new,
    // and it is the exact line the owner needs to add.
    return NextResponse.json(
      { error: "forbidden", hint: `Add DEV_BENCH_USER_IDS=${userId} to .env.local to open the dev benches to this account.` },
      { status: 403 },
    );
  }
  return { userId };
}

/* The benches only ever write to and read back from the temp folders. On
   macOS /tmp is a link to /private/tmp and os.tmpdir() sits under /var, a
   link to /private/var, so each root counts both as written and as resolved. */
const TEMP_ROOTS = Array.from(
  new Set(
    ["/tmp", tmpdir()].flatMap((root) => {
      const resolved = path.resolve(root);
      try {
        return [resolved, realpathSync(resolved)];
      } catch {
        return [resolved];
      }
    }),
  ),
);

/**
 * A folder from the query string, kept inside the temp folders so a request
 * can never write anywhere else on disk. Null when it points outside.
 */
export function tempPath(requested: string | null, fallback: string): string | null {
  const resolved = path.resolve(requested ?? fallback);
  const inside = TEMP_ROOTS.some((root) => resolved === root || resolved.startsWith(`${root}${path.sep}`));
  return inside ? resolved : null;
}

/** A file name from the query string, reduced to letters, digits and dashes. */
export function safeFileName(requested: string | null, fallback: string): string {
  const cleaned = (requested ?? "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}
