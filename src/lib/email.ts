import { Resend } from "resend";
import { site } from "@/lib/site";
import { waitlistOffer } from "@/lib/waitlist-offer";

function getResend() {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return null;
  return new Resend(key);
}

function fromAddress() {
  const configured = process.env.RESEND_FROM_EMAIL?.trim();
  if (configured) return configured;

  if (process.env.VERCEL === "1" || process.env.NODE_ENV === "production") {
    return null;
  }

  return `${site.name} <onboarding@resend.dev>`;
}

const supportEmail = `hello@${site.domain}`;

export type WaitlistEmailInput = {
  email: string;
  code: string;
  confirmToken: string;
  position: number;
  alreadyOnList: boolean;
};

export async function sendWaitlistConfirmation(
  input: WaitlistEmailInput,
): Promise<{ sent: boolean; reason?: string }> {
  const resend = getResend();
  if (!resend) {
    return { sent: false, reason: "missing-api-key" };
  }

  const from = fromAddress();
  if (!from) {
    return { sent: false, reason: "missing-from-email" };
  }

  const welcomeUrl = `${site.url}/welcome?code=${input.code}&confirm=${input.confirmToken}`;
  const referralUrl = `${site.url}/?ref=${input.code}`;
  const subject = `${site.name} waitlist confirmation (spot #${input.position})`;

  try {
    const { error } = await resend.emails.send({
      from,
      to: input.email,
      replyTo: supportEmail,
      subject,
      headers: {
        "List-Unsubscribe": `<mailto:${supportEmail}?subject=unsubscribe>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
      html: renderWaitlistHtml({
        ...input,
        welcomeUrl,
        referralUrl,
        subject,
      }),
      text: renderWaitlistText({
        ...input,
        welcomeUrl,
        referralUrl,
      }),
    });

    if (error) {
      console.error("Resend waitlist email failed", error);
      return { sent: false, reason: error.message };
    }

    return { sent: true };
  } catch (error) {
    console.error("Resend waitlist email threw", error);
    return {
      sent: false,
      reason: error instanceof Error ? error.message : "unknown",
    };
  }
}

function renderWaitlistText(input: {
  position: number;
  alreadyOnList: boolean;
  welcomeUrl: string;
  referralUrl: string;
}) {
  const intro = input.alreadyOnList
    ? `This confirms you are already on the ${site.name} waitlist.`
    : `This confirms your place on the ${site.name} waitlist.`;

  return [
    intro,
    "",
    `Queue position: #${input.position}`,
    `Confirm and open your spot (required for referral credit): ${input.welcomeUrl}`,
    "",
    `The studio is open — create your account with this email address to start writing.`,
    `Founding price locked for founding members: $${waitlistOffer.monthlyPrice}/mo, while the first ${waitlistOffer.spots} spots last.`,
    "",
    `Your personal invite link: ${input.referralUrl}`,
    "",
    `Support: ${supportEmail}`,
    site.name,
  ].join("\n");
}

function renderWaitlistHtml(input: {
  position: number;
  alreadyOnList: boolean;
  welcomeUrl: string;
  referralUrl: string;
  subject: string;
}) {
  const intro = input.alreadyOnList
    ? `This confirms you are already on the ${site.name} waitlist.`
    : `This confirms your place on the ${site.name} waitlist.`;

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(input.subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
      <p style="margin:0 0 8px;font-size:13px;color:#666666;">${escapeHtml(site.name)}</p>
      <h1 style="margin:0 0 20px;font-size:22px;line-height:1.3;font-weight:700;">
        Waitlist confirmation
      </h1>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
        ${escapeHtml(intro)}
      </p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
        Queue position: <strong>#${input.position}</strong>
      </p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
        Open this link to confirm your email (needed before referrals count):<br />
        <a href="${escapeHtml(input.welcomeUrl)}" style="color:#111111;">${escapeHtml(input.welcomeUrl)}</a>
      </p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
        The studio is open — create your account with this email address to
        start writing. Founding price for founding members:
        $${waitlistOffer.monthlyPrice}/mo, while the first ${waitlistOffer.spots} spots last.
      </p>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">
        Your personal invite link:<br />
        <a href="${escapeHtml(input.referralUrl)}" style="color:#111111;">${escapeHtml(input.referralUrl)}</a>
      </p>
      <p style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#666666;">
        Support:
        <a href="mailto:${escapeHtml(supportEmail)}" style="color:#666666;">${escapeHtml(supportEmail)}</a>
      </p>
    </div>
  </body>
</html>`;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/* ------------------------------------------------------------------ */
/* Printed copies                                                      */
/* ------------------------------------------------------------------ */

/*
 * The three emails of a printed-copy order: sent to the printer, shipped,
 * refunded. Transactional (the author paid for something), so no
 * unsubscribe header. Same contract as the waitlist email: never throws,
 * says whether it went out and why not. Plain English, one short message
 * each, with a link back to the book when we know which one it is.
 */

type PrintEmailResult = { sent: boolean; reason?: string };

export type PrintOrderConfirmedInput = {
  to: string;
  title: string;
  orderId: string;
  /** One sentence about delivery time, or null when the printer gave no estimate. */
  deliveryNote: string | null;
  bookId?: string | null;
};

export type PrintOrderShippedInput = {
  to: string;
  title: string;
  trackingUrl: string | null;
  carrier: string | null;
  bookId?: string | null;
};

export type PrintOrderRefundedInput = {
  to: string;
  title: string;
  /** The refunded amount, already formatted ("$24.98"). */
  amountLabel: string;
  /** Why, in one plain sentence. */
  reason: string;
  bookId?: string | null;
};

export async function sendPrintOrderConfirmed(input: PrintOrderConfirmedInput): Promise<PrintEmailResult> {
  const title = displayTitle(input.title);
  return sendPrintEmail({
    to: input.to,
    subject: `Your printed copy of "${title}" is on its way to the printer`,
    heading: "Your book is at the printer",
    paragraphs: [
      `We've sent "${title}" to our print partner. It will be printed to order as an 8.5 × 11 in paperback and shipped to the address you gave at checkout.`,
      input.deliveryNote ?? "We'll email you again as soon as it ships.",
      input.deliveryNote ? "We'll email you again as soon as it ships, with a tracking link when the carrier provides one." : null,
      `Order reference: ${input.orderId.slice(0, 8).toUpperCase()}`,
    ],
    link: bookLink(input.bookId, "Open your book"),
    tag: "print confirmed",
  });
}

export async function sendPrintOrderShipped(input: PrintOrderShippedInput): Promise<PrintEmailResult> {
  const title = displayTitle(input.title);
  const carrier = input.carrier?.trim() || null;
  return sendPrintEmail({
    to: input.to,
    subject: `Your printed copy of "${title}" has shipped`,
    heading: "Your book has shipped",
    paragraphs: [
      `Good news: your paperback of "${title}" is printed and on its way${carrier ? ` with ${carrier}` : ""}.`,
      input.trackingUrl
        ? "You can follow the parcel with the tracking link below."
        : "The carrier did not give us a tracking link for this parcel. It should arrive within the delivery time shown at checkout.",
    ],
    link: input.trackingUrl ? { url: input.trackingUrl, label: "Track your parcel" } : bookLink(input.bookId, "Open your book"),
    tag: "print shipped",
  });
}

export async function sendPrintOrderRefunded(input: PrintOrderRefundedInput): Promise<PrintEmailResult> {
  const title = displayTitle(input.title);
  return sendPrintEmail({
    to: input.to,
    subject: `Your printed copy of "${title}" has been refunded`,
    heading: "We've refunded your order",
    paragraphs: [
      input.reason,
      `We've refunded ${input.amountLabel} in full to the card you paid with. Depending on your bank, it can take 5 to 10 business days to show on your statement.`,
      `Sorry about this. If you'd like to try again or have a question, just reply to this email.`,
    ],
    link: bookLink(input.bookId, "Open your book"),
    tag: "print refunded",
  });
}

/**
 * A printed-copy order that needs a person: the printer hit an error on a
 * paid job, or a job could not be canceled after its refund (it will ship).
 * Sent to PRINT_ALERT_EMAIL, or the support address when that is unset.
 * Never throws.
 */
export async function sendPrintOrderAlert(input: {
  orderId: string;
  title: string;
  problem: string;
  details: (string | null)[];
}): Promise<PrintEmailResult> {
  const to = process.env.PRINT_ALERT_EMAIL?.trim() || site.contactEmail;
  return sendPrintEmail({
    to,
    subject: `[Print order] ${input.problem}: ${displayTitle(input.title)}`,
    heading: input.problem,
    paragraphs: [`Order ${input.orderId}`, ...input.details],
    link: null,
    tag: "print alert",
  });
}

function displayTitle(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim();
  if (!clean) return "your coloring book";
  return clean.length > 80 ? `${clean.slice(0, 79)}…` : clean;
}

function bookLink(bookId: string | null | undefined, label: string): { url: string; label: string } | null {
  if (!bookId) return null;
  return { url: `${site.url}/coloring/${encodeURIComponent(bookId)}`, label };
}

async function sendPrintEmail(input: {
  to: string;
  subject: string;
  heading: string;
  paragraphs: (string | null)[];
  link: { url: string; label: string } | null;
  tag: string;
}): Promise<PrintEmailResult> {
  const resend = getResend();
  if (!resend) return { sent: false, reason: "missing-api-key" };
  const from = fromAddress();
  if (!from) return { sent: false, reason: "missing-from-email" };

  const paragraphs = input.paragraphs.filter((paragraph): paragraph is string => Boolean(paragraph));
  try {
    const { error } = await resend.emails.send({
      from,
      to: input.to,
      replyTo: supportEmail,
      subject: input.subject,
      html: renderPrintHtml({ ...input, paragraphs }),
      text: [
        input.heading,
        "",
        ...paragraphs.flatMap((paragraph) => [paragraph, ""]),
        ...(input.link ? [`${input.link.label}: ${input.link.url}`, ""] : []),
        `Questions? ${supportEmail}`,
        site.name,
      ].join("\n"),
    });
    if (error) {
      console.error(`Resend ${input.tag} email failed`, error.message);
      return { sent: false, reason: error.message };
    }
    return { sent: true };
  } catch (error) {
    console.error(`Resend ${input.tag} email threw`, error instanceof Error ? error.message : error);
    return { sent: false, reason: error instanceof Error ? error.message : "unknown" };
  }
}

/* Inline styles only: mail clients ignore stylesheets. The honey of the
   app's primary colour on a warm white, black text. */
function renderPrintHtml(input: {
  subject: string;
  heading: string;
  paragraphs: string[];
  link: { url: string; label: string } | null;
}) {
  const body = input.paragraphs
    .map((paragraph) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;">${escapeHtml(paragraph)}</p>`)
    .join("\n      ");
  const button = input.link
    ? `<p style="margin:24px 0;">
        <a href="${escapeHtml(input.link.url)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#d4a017;color:#111111;font-size:15px;font-weight:700;text-decoration:none;">${escapeHtml(input.link.label)}</a>
      </p>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(input.subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#faf6ef;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;padding:32px 20px;">
      <p style="margin:0 0 8px;font-size:13px;color:#b8860b;font-weight:700;">${escapeHtml(site.name)}</p>
      <h1 style="margin:0 0 20px;font-size:22px;line-height:1.3;font-weight:700;">${escapeHtml(input.heading)}</h1>
      ${body}
      ${button}
      <p style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#666666;">
        Questions? Reply to this email or write to
        <a href="mailto:${escapeHtml(supportEmail)}" style="color:#666666;">${escapeHtml(supportEmail)}</a>.
      </p>
    </div>
  </body>
</html>`;
}

/* A signed-in person could not get into the studio. Sent to the founder so
   a stuck account is fixed the same day: Vercel keeps about an hour of logs,
   and every stuck sign-up is a customer lost. Never throws.

   At most one email per person per day for a problem with their account,
   and one per hour in all when the database or Clerk is unreachable (an
   outage would otherwise send one per visitor). Counted per server
   instance, and only once Resend has accepted the email, so a failed send
   is tried again on the next visit. */
const sentAccountAlerts = new Map<string, number>();

export async function sendAccountAlert(input: {
  clerkUserId: string | null;
  email: string | null;
  reason: string;
  detail: string | null;
}): Promise<void> {
  try {
    const resend = getResend();
    const from = fromAddress();
    if (!resend || !from) {
      console.error("account alert not sent (Resend not configured)", input.reason, input.clerkUserId);
      return;
    }
    const now = new Date();
    const databaseDown = input.reason === "unavailable" || input.reason === "database_unreachable";
    const clerkDown = input.reason === "clerk_unavailable";
    const outage = databaseDown || clerkDown;
    const key = outage
      ? `account-outage:${input.reason}:${now.toISOString().slice(0, 13)}`
      : `account-setup:${input.clerkUserId ?? "unknown"}:${now.toISOString().slice(0, 10)}`;
    // The key already carries the hour (outage) or the day (one person), so
    // having sent it once is enough: one email per outage-hour, one per person-day.
    if (sentAccountAlerts.has(key)) return;

    const to = process.env.ACCOUNT_ALERT_EMAIL?.trim() || site.contactEmail;
    const subject = databaseDown
      ? `[${site.name}] Studio unreachable: the database is not answering`
      : clerkDown
        ? `[${site.name}] Studio unreachable: Clerk (sign-in) is not answering`
        : `[${site.name}] A user could not open the studio (${input.reason})`;
    const lines = [
      databaseDown
        ? "Signed-in users are seeing the \"couldn't open your studio\" screen because the database did not answer. Check the Supabase project (paused?) right away. The screen retries on its own."
        : clerkDown
          ? "Signed-in users are seeing the \"couldn't open your studio\" screen because Clerk did not answer. Check status.clerk.com. The screen retries on its own."
          : "A signed-in user is stuck on the \"couldn't open your studio\" screen. Their account needs a manual fix.",
      "",
      `Reason: ${input.reason}`,
      `Details: ${input.detail ?? "none"}`,
      `First affected Clerk user id: ${input.clerkUserId ?? "unknown"}`,
      `First affected email: ${input.email ?? "unknown"}`,
      `Time (UTC): ${now.toISOString()}`,
    ];
    const { error } = await resend.emails.send({ from, to, subject, text: lines.join("\n") });
    if (error) {
      console.error("account alert email failed", error);
      return;
    }
    sentAccountAlerts.set(key, now.getTime());
  } catch (error) {
    console.error("account alert email threw", error);
  }
}
