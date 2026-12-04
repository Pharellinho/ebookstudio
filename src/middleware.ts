import { NextResponse, type NextRequest } from "next/server";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

/* The writing run's hand-over to its next slice: a server-to-server PUT with
   no Clerk session. The route verifies its signed token itself (generate/
   route.ts PUT); every other method on it stays behind the session check. */
function isScribeContinuation(request: NextRequest): boolean {
  return request.method === "PUT" && /^\/api\/books\/[^/]+\/generate$/.test(request.nextUrl.pathname);
}

const isProtectedPage = createRouteMatcher([
  "/dashboard(.*)",
  "/books(.*)",
  "/create(.*)",
  "/coloring(.*)",
  "/studio(.*)",
  "/account(.*)",
  "/upgrade(.*)",
]);

const isProtectedApi = createRouteMatcher([
  "/api/billing/checkout(.*)",
  "/api/billing/portal(.*)",
  "/api/billing/tier(.*)",
  "/api/billing/resume(.*)",
  "/api/billing/tier/preview(.*)",
  "/api/books(.*)",
  "/api/coloring(.*)",
]);

export default clerkMiddleware(async (auth, request) => {
  if (isProtectedPage(request)) {
    await auth.protect();
    return;
  }
  /* Not auth.protect() here: for a fetch() it answers with Next's HTML 404
     page, so a session that ended while a tab stayed open read as "this
     book no longer exists" or as a raw JSON parse error. The routes check
     the session themselves; this only gives the app the same 401 JSON
     they would, which the screens turn into "sign in again". */
  if (isProtectedApi(request)) {
    if (isScribeContinuation(request)) return;
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    return;
  }
  // A signed-in user never sees the landing: they go straight to their
  // studio, and leave it only by signing out. Done here rather than in the
  // page so the landing stays static for visitors and search engines.
  if (request.nextUrl.pathname === "/") {
    const { userId } = await auth();
    if (userId) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
