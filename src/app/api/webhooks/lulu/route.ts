import { NextResponse, after } from "next/server";
import { parseLuluJob, verifyLuluSignature } from "@/lib/print/lulu";
import { recordPrinterEvent } from "@/lib/print/orders";
import { handlePrinterSnapshot, sweepPrintOrders } from "@/lib/print/process";

/* A rejected or canceled job is refunded inside the request (a Lulu call
   and a Stripe call): seconds. The sweep that follows in after() may build
   and send up to three books' files, hence the same 300 s as the others. */
export const maxDuration = 300;

/**
 * Lulu calls this when a print job changes status. No Clerk, no origin
 * check: the HMAC of the raw body, keyed with our API secret, is the only
 * door (401 without it).
 *
 * Lulu retries a delivery that did not get a 2xx and switches the webhook
 * off after five failures in a row. So 500 is kept for real database
 * errors (worth a retry); anything we simply do not use is a 200.
 *
 * Handling is idempotent on its own (statuses only move forwards, each
 * email is sent once, refunds carry an idempotency key), so the event is
 * handled first and recorded after. Recording first would turn a failed
 * handling into a lost event: Lulu's retry would be skipped as already seen.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyLuluSignature(raw, request.headers.get("lulu-hmac-sha256"))) {
    return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const body = typeof payload === "object" && payload ? (payload as { topic?: unknown; data?: unknown }) : {};
  if (body.topic !== "PRINT_JOB_STATUS_CHANGED") {
    return NextResponse.json({ received: true, ignored: "topic" });
  }

  const snapshot = parseLuluJob(body.data);
  if (!snapshot) {
    console.warn("lulu webhook: unreadable print job");
    return NextResponse.json({ received: true, ignored: "data" });
  }

  try {
    await handlePrinterSnapshot(snapshot);
    await recordPrinterEvent(`lulu:${snapshot.id}:${snapshot.status}:${snapshot.changedAt ?? ""}`, "lulu");
  } catch (error) {
    console.error("lulu webhook failed", snapshot.id, snapshot.status, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "server_error" }, { status: 500 });
  }
  after(() => sweepPrintOrders());
  return NextResponse.json({ received: true });
}
