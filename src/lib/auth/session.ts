import "server-only";
import { cache } from "react";
import { auth, currentUser } from "@clerk/nextjs/server";
import { ensureProfile, profileSetupFailure, type Profile } from "@/lib/auth/profile";

/**
 * Returns the synced Supabase profile for the signed-in Clerk user, or null.
 * Cached per request: the app layout and the page both ask for it, and it
 * used to run (Clerk API call included) twice on every navigation.
 */
export const getCurrentProfile = cache(async function getCurrentProfile(): Promise<Profile | null> {
  const { userId } = await auth();
  if (!userId) return null;

  let user: Awaited<ReturnType<typeof currentUser>>;
  try {
    user = await currentUser();
  } catch (error) {
    /* currentUser() throws a 404 (it never returns null here) when the user
       was deleted in Clerk while their session token is still valid. That is
       not an outage. Anything else: Clerk briefly unreachable, a passing
       problem the error screen retries. */
    const holder = profileSetupFailure();
    const deleted = (error as { status?: unknown } | null)?.status === 404;
    holder.reason = deleted ? "clerk_user_missing" : "clerk_unavailable";
    holder.detail = `Clerk currentUser() failed: ${String(error)}`;
    console.error("[profile] setup failed: currentUser() threw", { clerkUserId: userId, error: String(error) });
    return null;
  }
  const email =
    user?.primaryEmailAddress?.emailAddress ??
    user?.emailAddresses[0]?.emailAddress;

  if (!user) {
    const holder = profileSetupFailure();
    holder.reason = "clerk_user_missing";
    holder.detail = "Clerk did not return the signed-in user (deleted while the session was still valid?)";
    console.error("[profile] setup failed: currentUser() returned null", { clerkUserId: userId });
    return null;
  }
  if (!email) {
    const holder = profileSetupFailure();
    holder.reason = "no_email";
    holder.detail = "the Clerk user has no email address";
    console.error("[profile] setup failed: the Clerk user has no email", { clerkUserId: userId });
    return null;
  }

  profileSetupFailure().email = email;
  return ensureProfile({
    clerkUserId: userId,
    email,
    displayName: user.fullName ?? user.firstName ?? null,
    imageUrl: user.imageUrl ?? null,
  });
});
