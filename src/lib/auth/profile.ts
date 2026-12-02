import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { cancelBillingOfDeletedAccount, loadBilling, type Billing } from "@/lib/billing/subscription";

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
    return null;
  }

  const email = input.email.trim().toLowerCase();
  if (!email) return null;

  /* Every signed-in page runs this, so the reads go out together instead of
     one after another, and the profile is only written when something on it
     actually changed. It used to cost four sequential round trips and a
     write on every click. */
  const [isFounderEligible, { data: existing }, billing] = await Promise.all([
    resolveFounderEligibility(supabase, email),
    supabase
      .from("profiles")
      .select("id, email, display_name, image_url, is_founder")
      .eq("id", input.clerkUserId)
      .maybeSingle(),
    loadBilling(input.clerkUserId),
  ]);

  if (existing) {
    const next = {
      email,
      display_name: input.displayName ?? existing.display_name,
      image_url: input.imageUrl ?? existing.image_url,
      // Re-sync so false grants from older logic are corrected, and
      // real founders who confirm after signup still get the flag.
      is_founder: isFounderEligible,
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
    is_founder: isFounderEligible,
  };
  let { data: created, error } = await supabase.from("profiles").insert(row).select(PROFILE_COLUMNS).single();

  /* 23505: a row already holds this id or this email. */
  if (error?.code === "23505") {
    // The same id: two first requests raced, or the read above failed for
    // a moment. The row is there, so use it.
    const raced = await profileById(supabase, input.clerkUserId);
    if (raced) return raced;

    // The same email under another Clerk id: see releaseStaleEmail. When it
    // frees the address, the insert is tried once more.
    if (await releaseStaleEmail(supabase, email, input.clerkUserId)) {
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
    console.error("ensureProfile insert failed", error);
    return null;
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
 */
async function releaseStaleEmail(supabase: Admin, email: string, newUserId: string): Promise<boolean> {
  if (!process.env.CLERK_SECRET_KEY?.startsWith("sk_live_")) return false;

  const { data: holder } = await supabase.from("profiles").select("id").eq("email", email).maybeSingle();
  if (!holder || holder.id === newUserId) return false;

  let deleted = false;
  try {
    const user = await (await clerkClient()).users.getUser(holder.id);
    const stillOwns = user.emailAddresses.some((address) => address.emailAddress.trim().toLowerCase() === email);
    if (stillOwns) return false;
  } catch (error) {
    // Only a clear "no such user" counts; a network error or a rate limit
    // proves nothing, and the next request will ask again.
    if ((error as { status?: unknown } | null)?.status !== 404) {
      console.error("ensureProfile: could not look up the previous owner of", email, error);
      return false;
    }
    deleted = true;
  }

  const { error } = await supabase
    .from("profiles")
    .update({ email: `${holder.id}@released.invalid`, updated_at: new Date().toISOString() })
    .eq("id", holder.id)
    .eq("email", email);
  if (error) {
    console.error("ensureProfile: could not release the email of", holder.id, error);
    return false;
  }

  if (deleted) {
    // For a row made through the test instance this fails (its Stripe
    // customer is in test mode, production uses the live key) and is only
    // logged: there is nothing live to cancel.
    try {
      await cancelBillingOfDeletedAccount(holder.id);
    } catch (billingError) {
      console.error("ensureProfile: could not cancel the billing of deleted account", holder.id, billingError);
    }
  }

  return true;
}

async function resolveFounderEligibility(
  supabase: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  email: string,
): Promise<boolean> {
  const { data: waitlistHit } = await supabase
    .from("waitlist")
    .select("founder, confirmed_at")
    .eq("email", email)
    .maybeSingle();

  return (
    waitlistHit?.founder === true && waitlistHit.confirmed_at != null
  );
}
