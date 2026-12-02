import type { ReactNode } from "react";
import Link from "next/link";
import type { ActivityItem } from "@/lib/billing/activity-copy";
import { CREDIT_TIERS, creditsTranslation, whatCreditsBuy } from "@/lib/billing/plans";
import { formatCredits } from "@/lib/billing/format";
import { ManageBillingButton } from "@/components/app/manage-billing-button";
import { ActivityList } from "@/components/app/settings/activity-list";
import { CreditMeter } from "@/components/app/settings/credit-meter";
import { SettingsCard } from "@/components/app/settings/settings-card";
import { TabLink } from "@/components/app/settings/settings-tabs";
import { creditsState, type SettingsState } from "@/components/app/settings/state";
import { btnPrimary } from "@/components/app/settings/ui";

export type ActivityResult = { ok: true; items: ActivityItem[] } | { ok: false } | null;

const BIG = "font-display text-4xl font-extrabold tracking-tight tabular-nums sm:text-5xl";

function BalanceHero({ s }: { s: SettingsState }) {
  let body: ReactNode;
  let action: ReactNode = null;

  if (s.paid) {
    const translation = creditsTranslation(s.balance, {
      state: creditsState(s),
      periodEnd: s.periodEnd,
      tierCredits: s.tier?.credits ?? null,
    });
    const reset = s.pastDue
      ? "Your monthly credits come back as soon as your payment goes through."
      : s.cancelling
        ? s.periodEnd
          ? `Usable until your plan ends on ${s.periodEnd}.`
          : "Usable until your plan ends."
        : s.tier && s.periodEnd
          ? `Resets to ${formatCredits(s.tier.credits)} on ${s.periodEnd}. Unused credits don't carry over.`
          : "Resets on every renewal. Unused credits don't carry over.";
    body = (
      <>
        <h2 id="balance-heading" className="text-sm font-medium text-muted-foreground">
          Credits left this month
        </h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className={BIG}>{formatCredits(s.balance)}</span>
          {s.tier ? <span className="text-sm text-muted-foreground">of {formatCredits(s.tier.credits)}</span> : null}
        </p>
        <CreditMeter balance={s.balance} total={s.tier?.credits ?? null} size="lg" className="mt-4" />
        <p className="mt-3 text-sm text-foreground">
          <span>{translation.text}</span>
          {translation.low ? <span className="font-medium"> Running low.</span> : null}
        </p>
        <p className="mt-1 text-[13px] text-muted-foreground">{reset}</p>
      </>
    );
    if (s.stripeOn && s.pastDue) {
      action = <ManageBillingButton flow="payment_method_update" variant="primary" label="Update payment method" />;
    } else if (s.stripeOn && !s.cancelling && !s.renewingSoon && !s.topTier) {
      action = (
        <TabLink to="plan" hash="change-tier" className={`${btnPrimary} w-full sm:w-auto`}>
          Get more credits
        </TabLink>
      );
    }
  } else if (s.exPro) {
    body = (
      <>
        <h2 id="balance-heading" className="text-sm font-medium text-muted-foreground">
          Your credits
        </h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className={BIG}>0</span>
          <span className="text-base font-semibold">credits</span>
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          {s.periodEnd ? `Pro ended on ${s.periodEnd}. ` : "Pro ended. "}Restart Pro to get monthly credits again.
        </p>
      </>
    );
    if (s.stripeOn) {
      action = (
        <TabLink to="plan" hash="choose-tier" className={`${btnPrimary} w-full sm:w-auto`}>
          Restart Pro
        </TabLink>
      );
    }
  } else if (!s.freeBookUsed) {
    body = (
      <>
        <h2 id="balance-heading" className="text-sm font-medium text-muted-foreground">
          Your free ebook
        </h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className={BIG}>1</span>
          <span className="text-base font-semibold">free ebook, ready to use</span>
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          Any format, written in full and read on screen. Exports, covers and coloring books come with Pro.
        </p>
      </>
    );
    action = (
      <Link href="/create" className={`${btnPrimary} w-full sm:w-auto`}>
        Write your free ebook
      </Link>
    );
  } else {
    body = (
      <>
        <h2 id="balance-heading" className="text-sm font-medium text-muted-foreground">
          Your free ebook
        </h2>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className={BIG}>0</span>
          <span className="text-base font-semibold">free ebooks left</span>
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          You&apos;ve used your free ebook. Pro gives you fresh credits every month.
        </p>
      </>
    );
    if (s.stripeOn) {
      action = (
        <TabLink to="plan" hash="choose-tier" className={`${btnPrimary} w-full sm:w-auto`}>
          Upgrade to Pro
        </TabLink>
      );
    }
  }

  return (
    <section aria-labelledby="balance-heading" className="rounded-2xl border border-border bg-background p-5 shadow-sm sm:p-8">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">{body}</div>
        {action ? <div className="w-full shrink-0 sm:w-auto">{action}</div> : null}
      </div>
    </section>
  );
}

function CreditCosts({ s }: { s: SettingsState }) {
  const base = s.paid ? s.balance : CREDIT_TIERS[0].credits;
  const rows = whatCreditsBuy(base);
  return (
    <SettingsCard
      id="credit-costs"
      title={s.paid ? `What ${formatCredits(s.balance)} credits can make` : `What Pro's ${formatCredits(base)} monthly credits make`}
      description="Every format has a fixed price, shown before you start. Counts are for one format at a time."
      flush
    >
      <div
        className="hidden grid-cols-[minmax(0,1fr)_7rem_8rem] gap-x-4 border-b border-border bg-surface px-6 py-2.5 text-[13px] font-medium text-muted-foreground sm:grid"
        aria-hidden="true"
      >
        <span>Format</span>
        <span className="text-right">Cost</span>
        <span className="text-right">You can make</span>
      </div>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li
            key={row.slug}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-5 py-3 sm:grid-cols-[minmax(0,1fr)_7rem_8rem] sm:px-6"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{row.name}</span>
              <span className="block text-[13px] text-muted-foreground tabular-nums sm:hidden">{row.credits} credits</span>
            </span>
            <span className="hidden text-right text-sm text-muted-foreground tabular-nums sm:block">
              {row.credits} credits
            </span>
            {row.count > 0 ? (
              <span className="text-right font-display text-base font-bold tabular-nums">
                {formatCredits(row.count)}
                <span className="sr-only"> {row.count === 1 ? "item" : "items"}</span>
              </span>
            ) : (
              <span className="text-right text-sm text-muted-foreground">Not enough yet</span>
            )}
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}

function Activity({ s, activity }: { s: SettingsState; activity: Exclude<ActivityResult, null> }) {
  return (
    <SettingsCard id="activity" title="Activity" description="Every credit in and out, with the book it went to." flush>
      {!activity.ok ? (
        <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">
          Couldn&apos;t load your activity right now. Your balance above is up to date.
        </p>
      ) : activity.items.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground sm:px-6">
          {s.paid
            ? "No activity yet. Credits you spend on books and covers will show up here."
            : "No credit activity to show."}
        </p>
      ) : (
        <ActivityList items={activity.items} limit={50} />
      )}
    </SettingsCard>
  );
}

const RULES = [
  "Your balance resets to your tier's credits on every renewal. Unused credits don't roll over.",
  "Every format has a fixed price, shown before you start a book.",
  "If a book or a cover run fails, the credits come back to you automatically.",
  "Moving up a tier adds credits right away. You pay only the difference for the days left in the cycle.",
];

function HowCreditsWork() {
  return (
    <SettingsCard id="how-credits-work" title="How credits work">
      <ul className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        {RULES.map((rule) => (
          <li key={rule} className="flex gap-3">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            {rule}
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}

/** The Credits tab: the balance in books, what it buys, and where it went. */
export function CreditsPanel({ state, activity }: { state: SettingsState; activity: ActivityResult }) {
  return (
    <>
      <BalanceHero s={state} />
      <CreditCosts s={state} />
      {activity ? <Activity s={state} activity={activity} /> : null}
      <HowCreditsWork />
    </>
  );
}
