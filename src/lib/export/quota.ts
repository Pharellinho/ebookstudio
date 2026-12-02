import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Gives back one attempt `checkRateLimit` counted under `key`, for an export
 * that failed on our side: the author asked for a file and got none, so it
 * should not cost one of their exports for the hour.
 *
 * The limiter keeps one row per key (count, window start). The refund is a
 * compare-and-swap on that row: if another request moved the count or a new
 * window began in the meantime, the refund is skipped rather than risk
 * wiping that other request's count. Without Supabase (the in-memory limiter
 * of local development) there is nothing to refund. Never throws.
 *
 * This reaches into the limiter's table from here only because the limiter
 * has no refund of its own yet; the day it has one, this should call it.
 */
export async function refundAttempt(key: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;
  try {
    const { data } = await supabase
      .from("api_rate_limits")
      .select("count, window_start")
      .eq("key", key)
      .maybeSingle();
    const row = data as { count: number; window_start: string } | null;
    if (!row || row.count <= 0) return;
    await supabase
      .from("api_rate_limits")
      .update({ count: row.count - 1 })
      .eq("key", key)
      .eq("count", row.count)
      .eq("window_start", row.window_start);
  } catch (error) {
    console.error("export attempt refund failed", error);
  }
}
