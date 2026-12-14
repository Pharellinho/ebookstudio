import "server-only";
import { cache } from "react";
import { clerkClient } from "@clerk/nextjs/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { cancelBillingOfDeletedAccount, loadBilling, type Billing } from "@/lib/billing/subscription";

/**
 * Why the signed-in user has no profile on this request. "unavailable" is
 * on our side and passes (the database paused, slow or briefly down): the
 * error screen retries on its own. The others need a person to look.
 */
export type ProfileSetupFailure =
  | "unavailable"
  | "clerk_unavailable"
  | "clerk_user_missing"
  | "not_configured"
  | "no_email"
  | "email_conflict"
  | "insert_failed";

/** The reasons that pass on their own: the error screen retries them before asking anything. */
export function isTemporarySetupFailure(reason: ProfileSetupFailure): boolean {
  return reason === "unavailable" || reason === "clerk_unavailable";
}

/** One per request (React cache): ensureProfile writes it, the app layout reads it. */
export const profileSetupFailure = cache(
  (): { reason: ProfileSetupFailure | null; detail: string | null; email: string | null } => ({
    reason: null,
    detail: null,
    email: null,
  }),
);

function failSetup(reason: ProfileSetupFailure, detail: string): null {
  const holder = profileSetupFailure();
  holder.reason = reason;
  holder.detail = detail;
  return null;
}

export type Profile = {
  id: string;
  email: string;
  displayName: string | null;
  imageUrl: string | null;
  isFounder: boolean;
  /** The subscription as Stripe last reported it; the free plan by default. */
  billing: Billing;
};

/**
 * Upsert a Clerk user into Supabase profiles.
 * Founding pricing only when waitlist.founder is true and email is confirmed
 * (same 100-spot cap as joinWaitlist — never "any waitlist row").
 */
export async function ensureProfile(input: {
  clerkUserId: string;
  email: string;
  displayName?: string | null;
  imageUrl?: string | null;
}): Promise<Profile | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    console.error("ensureProfile: Supabase is not configured");
    return failSetup("not_configured", "Supabase is not configured");
  }

  const email = input.email.trim().toLowerCase();
  if (!email) {
    console.error("[profile] setup failed: the Clerk user has no email", { clerkUserId: input.clerkUserId });
    return failSetup("no_email", "the Clerk user has no email address");
  }

  const readExisting = () =>
    supabase
      .from("profiles")
      .select("id, email, display_name, image_url, is_founder")
      .eq("id", input.clerkUserId)
      .maybeSingle();

  /* Every signed-in page runs this, so the reads go out together instead of
     one after another, and the profile is only written when something on it
     actually changed. It used to cost four sequential round trips and a
     write on every click. */
  let [isFounderEligible, { data: existing, error: readError }, billing] = await Promise.all([
    resolveFounderEligibility(supabase, email),
    readExisting(),
    loadBilling(input.clerkUserId),
  ]);

  /* A failed read is not "no profile yet". Treating it as one sent existing
     users, paying ones included, down the insert path and onto the "couldn't
     open your studio" screen whenever the database hiccuped or was waking
     up. Read once more; if it still fails, say the database is unavailable
     and write nothing. An error without a code is a network failure that
     supabase-js has already retried three times (1 s, 2 s, 4 s): reading
     again would only double the wait before the person sees anything. */
  if (readError) {
    if (readError.code) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      ({ data: existing, error: readError } = await readExisting());
    }
    if (readError) {
      console.error("[profile] setup failed: profile read failed", {
        clerkUserId: input.clerkUserId,
        code: readError.code,
        message: readError.message,
      });
      return failSetup("unavailable", `profile read failed: ${readError.code ?? ""} ${readError.message}`);
    }
    [isFounderEligible, billing] = await Promise.all([
      resolveFounderEligibility(supabase, email),
      loadBilling(input.clerkUserId),
    ]);
  }

  if (existing) {
    const next = {
      email,
      display_name: input.displayName ?? existing.display_name,
      image_url: input.imageUrl ?? existing.image_url,
      // Re-sync so false grants from older logic are corrected, and
      // real founders who confirm after signup still get the flag. A failed
      // waitlist read (null) proves nothing: the flag stays as it is.
      is_founder: isFounderEligible ?? existing.is_founder,
    };
    const unchanged =
      existing.email === next.email &&
      existing.display_name === next.display_name &&
      existing.image_url === next.image_url &&
      existing.is_founder === next.is_founder;

    if (unchanged) {
      return {
        id: existing.id,
        email: existing.email,
        displayName: existing.display_name,
        imageUrl: existing.image_url,
        isFounder: existing.is_founder,
        billing,
      };
    }

    const { data: updated, error } = await supabase
      .from("profiles")
      .update({ ...next, updated_at: new Date().toISOString() })
      .eq("id", input.clerkUserId)
      .select("id, email, display_name, image_url, is_founder")
      .single();

    if (error || !updated) {
      console.error("ensureProfile update failed", error);
      return {
        id: existing.id,
        email: existing.email,
        displayName: existing.display_name,
        imageUrl: existing.image_url,
        isFounder: existing.is_founder,
        billing,
      };
    }

    return {
      id: updated.id,
      email: updated.email,
      displayName: updated.display_name,
      imageUrl: updated.image_url,
      isFounder: updated.is_founder,
      billing,
    };
  }

  const row: {
    id: string;
    email: string;
    display_name: string | null;
    image_url: string | null;
    is_founder: boolean;
  } = {
    id: input.clerkUserId,
    email,
    display_name: input.displayName ?? null,
    image_url: input.imageUrl ?? null,
    is_founder: isFounderEligible ?? false,
  };
  let { data: created, error } = await supabase.from("profiles").insert(row).select(PROFILE_COLUMNS).single();
  let releaseOutcome: ReleaseOutcome | null = null;

  /* 23505: a row already holds this id, or (before migration 0020 made the
     email non-unique) this email. */
  if (error?.code === "23505") {
    // The same id: two first requests raced, or the read above failed for
    // a moment. The row is there, so use it.
    const raced = await profileById(supabase, input.clerkUserId);
    if (raced) return raced;

    // Only the email index sends us to releaseStaleEmail. After migration
    // 0020 it no longer exists, and a 23505 can only be this user's own id:
    // the row is there but could not be read just now, which passes.
    const onEmail = `${error.message} ${error.details ?? ""}`.includes("profiles_email_idx");
    if (!onEmail) {
      console.error("[profile] setup failed: own row exists but could not be read", {
        clerkUserId: input.clerkUserId,
        message: error.message,
      });
      return failSetup("unavailable", `own profile row could not be read after ${error.message}`);
    }

    // The same email under another Clerk id: see releaseStaleEmail. When it
    // frees the address (or finds it already free), the insert is tried once
    // more.
    releaseOutcome = await releaseStaleEmail(supabase, email, input.clerkUserId);
    if (releaseOutcome === "released" || releaseOutcome === "no_holder") {
      /* The new account starts with its own free book. The old row's
         free_book_used is not carried over: a row that production Clerk
         answers 404 for may never have been a production account at all
         (local and preview sign-ups land in this database through Clerk's
         test instance), and carrying it made a first real sign-up open on
         "Your free book has been used" with no book. Deleting an account to
         get a second free book costs more effort than a new address. */
      ({ data: created, error } = await supabase
        .from("profiles")
        .insert(row)
        .select(PROFILE_COLUMNS)
        .single());
      if (error?.code === "23505") {
        const again = await profileById(supabase, input.clerkUserId);
        if (again) return again;
      }
    }
  }

  if (error || !created) {
    /* One line that says who and why: the logs only ever said "insert
       failed 23505", which could not tell the causes apart. */
    console.error("[profile] setup failed: insert failed", {
      clerkUserId: input.clerkUserId,
      code: error?.code ?? null,
      message: error?.message ?? "no row returned",
      releaseOutcome,
    });
    if (error?.code === "23505") {
      return failSetup("email_conflict", `email held by another profile (release: ${releaseOutcome ?? "not tried"})`);
    }
    /* No Postgres code (network, timeout) or a PostgREST one: the database
       did not answer properly, which passes. A Postgres code is a refusal
       that will repeat, so a person has to look. */
    const passing = !error?.code || error.code.startsWith("PGRST");
    const detail = `profile insert failed: ${error?.code ?? ""} ${error?.message ?? "no row returned"}`;
    return failSetup(passing ? "unavailable" : "insert_failed", detail);
  }

  return {
    id: created.id,
    email: created.email,
    displayName: created.display_name,
    imageUrl: created.image_url,
    isFounder: created.is_founder,
    billing: await loadBilling(created.id),
  };
}

const PROFILE_COLUMNS = "id, email, display_name, image_url, is_founder";

type Admin = NonNullable<ReturnType<typeof getSupabaseAdmin>>;

async function profileById(supabase: Admin, id: string): Promise<Profile | null> {
  const { data } = await supabase.from("profiles").select(PROFILE_COLUMNS).eq("id", id).maybeSingle();
  if (!data) return null;
  return {
    id: data.id,
    email: data.email,
    displayName: data.display_name,
    imageUrl: data.image_url,
    isFounder: data.is_founder,
    billing: await loadBilling(data.id),
  };
}

/**
 * A new Clerk user whose email is still held by another profile row. That
 * happens when someone deletes their account from Profile and later signs
 * up again with the same address: Clerk gives them a new id, but the old
 * row (and its unique email) stayed behind, so the insert failed on every
 * request and they were locked out of the studio for good.
 *
 * Clerk is asked about the old row's user. If that user no longer exists,
 * or no longer owns this address (they changed it in Clerk), the old row's
 * email is out of date: it is replaced by a placeholder so the new profile
 * can take the address. The old row's books stay where they were. A deleted
 * account's Stripe subscriptions are cancelled here too, in case the Clerk
 * webhook (/api/webhooks/clerk) did not do it already.
 *
 * Only on the production Clerk instance: local development and preview
 * deployments share this database with production, and their Clerk instance
 * knows none of the production users. To them every production user looks
 * deleted, and a test sign-up would strip a real customer's email.
 *
 * Every refusal is logged with its reason. On 14 Dec 2026 this returned
 * "no" without a word in production (the guard was a raw sk_live_ prefix
 * test) and a real account stayed locked out with nothing in the logs.
 */
type ReleaseOutcome =
  | "released"
  | "not_production_clerk"
  | "holder_lookup_failed"
  | "no_holder"
  | "holder_is_self"
  | "still_owned"
  | "clerk_lookup_failed"
  | "release_failed";

/** The production Clerk instance: its keys are pk_live_ / sk_live_ (spaces or quotes pasted around them do not count against it). */
function isProductionClerk(): boolean {
  const clean = (value: string | undefined) => value?.trim().replace(/^["']|["']$/g, "") ?? "";
  return (
    clean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY).startsWith("pk_live_") ||
    clean(process.env.CLERK_SECRET_KEY).startsWith("sk_live_")
  );
}

async function releaseStaleEmail(supabase: Admin, email: string, newUserId: string): Promise<ReleaseOutcome> {
  const refuse = (outcome: ReleaseOutcome, details: Record<string, unknown> = {}): ReleaseOutcome => {
    console.error("[profile] releaseStaleEmail refused", { outcome, newUserId, ...details });
    return outcome;
  };

  if (!isProductionClerk()) return refuse("not_production_clerk");

  const { data: holders, error: lookupError } = await supabase
    .from("profiles")
    .select("id")
    .eq("email", email)
    .limit(1);
  if (lookupError) return refuse("holder_lookup_failed", { code: lookupError.code, message: lookupError.message });
  const holder = holders?.[0];
  if (!holder) return refuse("no_holder");
  if (holder.id === newUserId) return refuse("holder_is_self");

  let deleted = false;
  try {
    const user = await (await clerkClient()).users.getUser(holder.id);
    const stillOwns = user.emailAddresses.some((address) => address.emailAddress.trim().toLowerCase() === email);
    if (stillOwns) return refuse("still_owned", { holderId: holder.id });
  } catch (error) {
    // Only a clear "no such user" counts; a network error or a rate limit
    // proves nothing, and the next request will ask again.
    if ((error as { status?: unknown } | null)?.status !== 404) {
      return refuse("clerk_lookup_failed", { holderId: holder.id, error: String(error) });
    }
    deleted = true;
  }

  const { data: released, error } = await supabase
    .from("profiles")
    .update({ email: `${holder.id}@released.invalid`, updated_at: new Date().toISOString() })
    .eq("id", holder.id)
    .eq("email", email)
    .select("id");
  if (error) return refuse("release_failed", { holderId: holder.id, code: error.code, message: error.message });
  // Zero rows: the address moved between the read and this write (another
  // request released it first). The insert is tried again either way.

  if (deleted && released?.length) {
    // For a row made through the test instance this fails (its Stripe
    // customer is in test mode, production uses the live key) and is only
    // logged: there is nothing live to cancel.
    try {
      await cancelBillingOfDeletedAccount(holder.id);
    } catch (billingError) {
      console.error("ensureProfile: could not cancel the billing of deleted account", holder.id, billingError);
    }
  }

  return "released";
}

async function resolveFounderEligibility(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  email: string,
): Promise<boolean | null> {
  const { data: waitlistHit, error } = await supabase
    .from("waitlist")
    .select("founder, confirmed_at")
    .eq("email", email)
    .maybeSingle();
  if (error) {
    console.error("[profile] founder eligibility read failed", { code: error.code, message: error.message });
    return null;
  }

  return (
    waitlistHit?.founder === true && waitlistHit.confirmed_at != null
  );
}
