import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { sweepPrintOrders } from "@/lib/print/process";

/* The sweep may build and send up to three books' print files. */
export const maxDuration = 300;

/**
 * Vercel Cron (vercel.json) calls this once a day: every author's open
 * printed-copy orders move along even when nobody opens a book page and no
 * webhook arrives (retries, held refunds, refunded jobs to cancel, missed
 * webhooks). The sweep also runs after print requests and webhooks; this
 * is the floor.
 *
 * Vercel sends `Authorization: Bearer <CRON_SECRET>`. Without CRON_SECRET
 * set, the route refuses everything: an open endpoint would let anyone
 * make us call Lulu and Stripe.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    console.error("print cron: CRON_SECRET is not set, the daily print sweep cannot run");
    return NextResponse.json({ error: "cron_not_configured" }, { status: 503 });
  }
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  await sweepPrintOrders({ force: true });
  return NextResponse.json({ ok: true });
}
