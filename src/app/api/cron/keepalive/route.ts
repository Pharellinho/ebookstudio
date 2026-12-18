import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { sendAccountAlert } from "@/lib/email";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Vercel Cron (vercel.json) calls this once a day. One tiny read keeps the
 * production Supabase project active: on the free plan a project pauses
 * after about a week without activity, and while it is paused nobody can
 * open the studio (the public pages keep working, so it goes unnoticed).
 * When the read fails, the founder gets an email right away.
 *
 * With CRON_SECRET set, Vercel sends `Authorization: Bearer <CRON_SECRET>`
 * and anything else is refused. Without it the route still answers: it reads
 * one id and returns nothing about it, so there is nothing to protect.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret) {
    const given = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    console.error("keepalive: Supabase is not configured");
    return NextResponse.json({ ok: false }, { status: 503 });
  }

  const { error } = await supabase.from("profiles").select("id").limit(1);
  if (error) {
    console.error("keepalive: the database did not answer", { code: error.code, message: error.message });
    if (process.env.VERCEL_ENV === "production") {
      await sendAccountAlert({
        clerkUserId: null,
        email: null,
        reason: "database_unreachable",
        detail: `daily keep-alive read failed: ${error.code ?? ""} ${error.message}`,
      });
    }
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
