import type { ReactNode } from "react";
import { ArrowRight, CloudOff, CreditCard, Download, ExternalLink } from "lucide-react";
import type { BillingDetails, BillingDetailsResult, CardInfo, InvoiceRow } from "@/lib/billing/details";
import { formatDate, formatMoney } from "@/lib/billing/format";
import { ManageBillingButton } from "@/components/app/manage-billing-button";
import { InlineNote, SettingsCard } from "@/components/app/settings/settings-card";
import { StatusChip } from "@/components/app/settings/status-chip";
import { TierLadder, type LadderBlock } from "@/components/app/settings/tier-ladder";
import { btnSmall, textLink } from "@/components/app/settings/ui";

/*
 * The Stripe-backed blocks of Plan & billing. Each one awaits the same
 * cached promise inside its own <Suspense>, so the page shows our own data
 * at once and a slow or failing Stripe only blanks the block that needs it.
 */

type DetailsPromise = Promise<BillingDetailsResult> | null;

async function settle(promise: DetailsPromise): Promise<BillingDetails | null> {
  if (!promise) return null;
  try {
    const result = await promise;
    return result.ok ? result.details : null;
  } catch {
    return null;
  }
}

const PULSE = "rounded bg-muted animate-pulse motion-reduce:animate-none";

/* ── Hero: pending upgrade ─────────────────────────────────────────────── */

export async function HeroStripeSlot({ promise }: { promise: DetailsPromise }) {
  const details = await settle(promise);
  if (!details?.pendingUpgradeUrl) return null;
  return (
    <InlineNote className="mt-4">
      Your upgrade is waiting for your bank&apos;s confirmation.{" "}
      <a href={details.pendingUpgradeUrl} className={textLink}>
        Finish confirming
      </a>
    </InlineNote>
  );
}

/* ── Tier ladder, once we know whether an upgrade is pending ───────────── */

export async function LadderGate({
  promise,
  current,
  preselect,
  periodEnd,
  baseBlock,
  renewingSoon,
}: {
  promise: DetailsPromise;
  current: number | null;
  preselect: number | null;
  periodEnd: string | null;
  /** past_due or cancelling, known from our own data. */
  baseBlock: Extract<LadderBlock, "past_due" | "cancelling"> | null;
  renewingSoon: boolean;
}) {
  const details = await settle(promise);
  const pendingUrl = details?.pendingUpgradeUrl ?? null;
  const blocked: LadderBlock = baseBlock ?? (pendingUrl ? "pending" : renewingSoon ? "renewing_soon" : null);
  return (
    <TierLadder
      mode="paid"
      current={current}
      preselect={preselect}
      periodEnd={periodEnd}
      blocked={blocked}
      pendingUrl={pendingUrl}
    />
  );
}

export function LadderSkeleton() {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex min-h-16 items-center justify-between rounded-xl border border-border px-4 py-3">
          <span className="space-y-2">
            <span className={`block h-3 w-24 ${PULSE}`} />
            <span className={`block h-3 w-32 ${PULSE}`} />
          </span>
          <span className={`h-3 w-10 ${PULSE}`} />
        </div>
      ))}
    </div>
  );
}

/* ── Payment ───────────────────────────────────────────────────────────── */

const ROW = "grid gap-1 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:px-6";
const WALLETS: Record<string, string> = { apple_pay: "Apple Pay", google_pay: "Google Pay", link: "Link" };

function expiryChip(card: Extract<CardInfo, { kind: "card" }>, now: Date) {
  // A card works through the last day of its expiry month.
  const end = Date.UTC(card.expYear, card.expMonth, 1);
  const left = end - now.getTime();
  if (left <= 0) return <StatusChip tone="danger">Expired</StatusChip>;
  if (left <= 30 * 86_400_000) return <StatusChip tone="neutral">Expires soon</StatusChip>;
  return null;
}

function PaymentMethodValue({ card }: { card: BillingDetails["card"] }) {
  if (card === "error") return <span className="text-muted-foreground">Couldn&apos;t load this right now.</span>;
  if (!card) return <span className="text-muted-foreground">No payment method on file</span>;
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-surface" aria-hidden="true">
        <CreditCard className="size-4" />
      </span>
      {card.kind === "card" ? (
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              {card.brand} •••• {card.last4}
            </span>
            {expiryChip(card, new Date())}
          </span>
          <span className="block text-[13px] text-muted-foreground">
            Expires {String(card.expMonth).padStart(2, "0")}/{card.expYear}
            {card.wallet && WALLETS[card.wallet] ? ` · via ${WALLETS[card.wallet]}` : ""}
          </span>
        </span>
      ) : (
        <span className="font-medium">{card.type}</span>
      )}
    </span>
  );
}

export async function PaymentCard({
  promise,
  tierPrice,
  periodEnd,
  cancelling,
  pastDue,
}: {
  promise: DetailsPromise;
  /** Tier price in dollars, to spot a discounted next charge; null if unknown. */
  tierPrice: number | null;
  /** Formatted end of the period. */
  periodEnd: string | null;
  cancelling: boolean;
  pastDue: boolean;
}) {
  const details = await settle(promise);

  if (!details) {
    return (
      <PaymentShell>
        <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="flex items-start gap-3 text-sm text-muted-foreground">
            <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Couldn&apos;t load your payment details from Stripe right now. Your plan isn&apos;t affected.
          </p>
          <ManageBillingButton variant="link" label="Open billing portal" />
        </div>
      </PaymentShell>
    );
  }

  const { card, nextCharge, openInvoice } = details;
  let next: ReactNode;
  let nextAction: ReactNode = null;
  if (pastDue) {
    next = openInvoice ? (
      <>
        <span className="font-semibold">{formatMoney(openInvoice.amount, openInvoice.currency)} overdue</span>
        <span className="block text-[13px] text-muted-foreground">Stripe retries automatically. Pay now to settle it.</span>
      </>
    ) : (
      <>
        <span className="font-semibold">Last payment failed</span>
        <span className="block text-[13px] text-muted-foreground">Stripe retries automatically.</span>
      </>
    );
    if (openInvoice) {
      nextAction = (
        <a href={openInvoice.url} className={btnSmall}>
          Pay invoice
        </a>
      );
    }
  } else if (cancelling) {
    next = (
      <>
        None
        <span className="block text-[13px] text-muted-foreground">
          {periodEnd ? `Pro ends on ${periodEnd}.` : "Pro ends at the end of this period."}
        </span>
      </>
    );
  } else if (nextCharge && nextCharge !== "error") {
    const date = formatDate(nextCharge.date) ?? periodEnd;
    next = (
      <>
        {formatMoney(nextCharge.amount, nextCharge.currency)}
        {date ? ` on ${date}` : ""}
        {tierPrice !== null && nextCharge.amount !== tierPrice * 100 ? (
          <span className="block text-[13px] text-muted-foreground">Includes a discount or account credit.</span>
        ) : null}
      </>
    );
  } else {
    next = (
      <>
        {periodEnd ? `On ${periodEnd}` : "At your next renewal"}
        <span className="block text-[13px] text-muted-foreground">Amount unavailable right now</span>
      </>
    );
  }

  return (
    <PaymentShell>
      <dl className="divide-y divide-border">
        <div className={ROW}>
          <dt className="text-sm font-semibold">Payment method</dt>
          <dd className="min-w-0 text-sm">
            <PaymentMethodValue card={card} />
          </dd>
          <dd className="mt-2 self-start sm:mt-0 sm:self-auto">
            <ManageBillingButton flow="payment_method_update" variant="small" label={card ? "Update" : "Add"} />
          </dd>
        </div>
        <div className={ROW}>
          <dt className="text-sm font-semibold">Next charge</dt>
          <dd className="min-w-0 text-sm tabular-nums">{next}</dd>
          {nextAction ? <dd className="mt-2 self-start sm:mt-0 sm:self-auto">{nextAction}</dd> : null}
        </div>
        <div className={ROW}>
          <dt className="text-sm font-semibold">Billing details</dt>
          <dd className="text-sm text-muted-foreground">Name, address and tax ID on your invoices.</dd>
          <dd className="mt-2 self-start sm:mt-0 sm:self-auto">
            <ManageBillingButton variant="small" label="Edit" />
          </dd>
        </div>
      </dl>
    </PaymentShell>
  );
}

function PaymentShell({ children }: { children: ReactNode }) {
  return (
    <SettingsCard
      id="payment"
      title="Payment"
      description="The card Stripe charges, and when."
      flush
      footer="Payments are processed securely by Stripe. We never see your full card number."
    >
      {children}
    </SettingsCard>
  );
}

export function PaymentSkeleton() {
  return (
    <SettingsCard id="payment" title="Payment" description="The card Stripe charges, and when." flush>
      <div className="divide-y divide-border" aria-hidden="true">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex h-[4.5rem] items-center justify-between gap-4 px-5 sm:px-6">
            <span className={`h-3 w-32 ${PULSE}`} />
            <span className={`h-3 w-20 ${PULSE}`} />
          </div>
        ))}
      </div>
    </SettingsCard>
  );
}

/* ── Invoices ──────────────────────────────────────────────────────────── */

function describe(invoice: InvoiceRow): string {
  const credits = invoice.credits ? ` · ${invoice.credits.toLocaleString("en-US")} credits` : "";
  if (invoice.kind === "first") return `Pro${credits} · first month`;
  if (invoice.kind === "renewal") return `Pro${credits} · monthly`;
  if (invoice.kind === "upgrade") {
    return invoice.credits ? `Upgrade to ${invoice.credits.toLocaleString("en-US")} credits · prorated` : "Upgrade · prorated";
  }
  return "Pro";
}

function statusChip(status: InvoiceRow["status"]) {
  if (status === "paid") return <StatusChip tone="plain">Paid</StatusChip>;
  if (status === "open") return <StatusChip tone="danger">Due</StatusChip>;
  return <StatusChip tone="danger">Unpaid</StatusChip>;
}

const ICON_LINK = "inline-flex size-9 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function InvoiceLink({ invoice }: { invoice: InvoiceRow }) {
  const name = invoice.number ?? formatDate(invoice.date) ?? "";
  if (invoice.status === "open" && invoice.hostedUrl) {
    return (
      <a href={invoice.hostedUrl} className={`${textLink} inline-flex min-h-9 items-center px-2`} aria-label={`Pay invoice ${name}`}>
        Pay
      </a>
    );
  }
  if (invoice.pdfUrl) {
    return (
      <a href={invoice.pdfUrl} className={ICON_LINK} aria-label={`Download invoice ${name} as PDF`}>
        <Download className="size-4" aria-hidden="true" />
      </a>
    );
  }
  if (invoice.hostedUrl) {
    return (
      <a href={invoice.hostedUrl} className={ICON_LINK} aria-label={`View invoice ${name}`}>
        <ExternalLink className="size-4" aria-hidden="true" />
      </a>
    );
  }
  return <span className="inline-block size-9" aria-hidden="true" />;
}

function InvoicesShell({ children, portalLink }: { children: ReactNode; portalLink: boolean }) {
  return (
    <SettingsCard
      id="invoices"
      title="Invoices"
      description="Receipts for every payment, as PDF."
      flush
      footerAction={
        portalLink ? (
          <ManageBillingButton
            variant="link"
            label="View all in billing portal"
            icon={<ArrowRight className="size-4" aria-hidden="true" />}
          />
        ) : undefined
      }
    >
      {children}
    </SettingsCard>
  );
}

export async function InvoicesCard({ promise }: { promise: DetailsPromise }) {
  const details = await settle(promise);
  const invoices = details?.invoices;

  if (!invoices || invoices === "error") {
    return (
      <InvoicesShell portalLink>
        <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">
          Couldn&apos;t load your invoices right now. They&apos;re also in the billing portal.
        </p>
      </InvoicesShell>
    );
  }
  if (invoices.items.length === 0) {
    return (
      <InvoicesShell portalLink={false}>
        <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">
          No invoices yet. Your first one appears here after you upgrade.
        </p>
      </InvoicesShell>
    );
  }

  const TH = "border-b border-border bg-surface px-6 py-2.5 text-left text-[13px] font-medium text-muted-foreground";
  return (
    <InvoicesShell portalLink={invoices.hasMore}>
      <table className="hidden w-full text-sm sm:table">
        <caption className="sr-only">Your latest invoices</caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>Date</th>
            <th scope="col" className={TH}>Description</th>
            <th scope="col" className={`${TH} text-right`}>Amount</th>
            <th scope="col" className={TH}>Status</th>
            <th scope="col" className={TH}>
              <span className="sr-only">Download</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.items.map((invoice) => (
            <tr key={invoice.id} className="border-t border-border first:border-t-0">
              <td className="whitespace-nowrap px-6 py-3 tabular-nums">{formatDate(invoice.date)}</td>
              <td className="px-6 py-3 font-medium">{describe(invoice)}</td>
              <td className="whitespace-nowrap px-6 py-3 text-right font-semibold tabular-nums">
                {formatMoney(invoice.amount, invoice.currency)}
              </td>
              <td className="px-6 py-3">{statusChip(invoice.status)}</td>
              <td className="px-6 py-1.5 text-right">
                <InvoiceLink invoice={invoice} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="divide-y divide-border sm:hidden">
        {invoices.items.map((invoice) => (
          <li key={invoice.id} className="flex items-start justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="line-clamp-1 text-sm font-medium">{describe(invoice)}</p>
              <p className="text-[13px] text-muted-foreground tabular-nums">{formatDate(invoice.date)}</p>
            </div>
            <div className="flex shrink-0 items-start gap-1">
              <div className="flex flex-col items-end gap-1">
                <span className="text-sm font-semibold tabular-nums">{formatMoney(invoice.amount, invoice.currency)}</span>
                {statusChip(invoice.status)}
              </div>
              <InvoiceLink invoice={invoice} />
            </div>
          </li>
        ))}
      </ul>
    </InvoicesShell>
  );
}

export function InvoicesSkeleton() {
  return (
    <SettingsCard id="invoices" title="Invoices" description="Receipts for every payment, as PDF." flush>
      <div className="divide-y divide-border" aria-hidden="true">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex h-14 items-center justify-between gap-4 px-5 sm:px-6">
            <span className={`h-3 w-40 ${PULSE}`} />
            <span className={`h-3 w-16 ${PULSE}`} />
          </div>
        ))}
      </div>
    </SettingsCard>
  );
}
