"use client";

import { useLayoutEffect } from "react";
import { useAuth } from "@clerk/nextjs";

/**
 * Keeps <html data-auth> in step with Clerk once Clerk has loaded. The
 * public header and footer read that attribute (see site-header.tsx) to
 * show "Open studio" and hide the landing's /#… links for a signed-in
 * reader, so the marketing pages can stay static HTML.
 *
 * The root layout's script makes the first guess from Clerk's cookie before
 * paint; this is the correction when the guess was stale (a session that
 * expired, a sign-in or sign-out in this tab). Renders nothing.
 */
export function AuthStateSync() {
  const { isLoaded, isSignedIn } = useAuth();

  // Before paint, so a page reached by client navigation never shows the
  // wrong variant for a frame.
  useLayoutEffect(() => {
    if (!isLoaded) return;
    if (isSignedIn) document.documentElement.setAttribute("data-auth", "in");
    else document.documentElement.removeAttribute("data-auth");
  }, [isLoaded, isSignedIn]);

  return null;
}
