import type { ReactNode } from "react";
import Link from "next/link";
import { CREDIT_TIERS, creditsTranslation, DEFAULT_TIER, GUIDE_CREDITS } from "@/lib/billing/plans";
import { formatCredits } from "@/lib/billing/format";
import { ManageBillingButton } from "@/components/app/manage-billing-button";
import { CreditMeter } from "@/components/app/settings/credit-meter";
import { ResumeButton } from "@/components/app/settings/resume-button";
import { TabLink } from "@/components/app/settings/settings-tabs";
import { creditsState, type SettingsState } from "@/components/app/settings/state";
import { StatusChip, type ChipTone } from "@/components/app/settings/status-chip";
import { actionGroup, actionItem, btnPrimary, btnSecondary, textLink } from "@/components/app/settings/ui";

type HeroCopy = {
  title: string;
  chip: { tone: ChipTone; label: string };
  priceLine: string;
  stateLine: string;
  actions: ReactNode[];
  actionNote: string | null;
};

const PRIMARY = `${btnPrimary} ${actionItem}`;
const SECONDARY = `${btnSecondary} ${actionItem}`;
const STARTING_NOTE = `Pro starts at $${DEFAULT_TIER.price} a month for ${formatCredits(DEFAULT_TIER.credits)} credits.`;

function upgradeLink(label: string) {
  return (
    <TabLink key="upgrade" to="plan" hash="choose-tier" className={PRIMARY}>
      {label}
    </TabLink>
  );
}

function heroCopy(s: SettingsState): HeroCopy {
  const N = s.tier ? formatCredits(s.tier.credits) : null;
  const D = s.periodEnd;

  if (s.activating) {
    return {
      title: "Pro",
      chip: { tone: "pending", label: "Activating" },
      priceLine: "Payment received",
      stateLine: "We're switching your account to Pro. This usually takes a few seconds.",
      actions: [],
      actionNote: null,
    };
  }

  if (!s.paid) {
    const note = s.stripeOn ? STARTING_NOTE : null;
    if (s.incomplete) {
      return {
        title: "Free",
        chip: { tone: "plain", label: "Payment not finished" },
        priceLine: "Checkout not completed",
        stateLine:
          "Your Pro payment didn't go through, so you weren't charged. You can try again with the same or a different card.",
        actions: s.stripeOn ? [upgradeLink("Try again")] : [],
        actionNote: null,
      };
    }
    if (s.exPro) {
      return {
        title: "Free",
        chip: { tone: "plain", label: "Pro ended" },
        priceLine: D ? `Pro ended on ${D}` : "Pro ended",
        stateLine: "Your books are still here. Restart Pro to get monthly credits again and export new books.",
        actions: s.stripeOn ? [upgradeLink("Restart Pro")] : [],
        actionNote: note,
      };
    }
    if (s.freeBookUsed) {
      return {
        title: "Free",
        chip: { tone: "plain", label: "Free" },
        priceLine: "$0 · free ebook used",
        stateLine:
          "You've used your free ebook. Pro gives you fresh credits every month to write, export and sell more books.",
        actions: s.stripeOn ? [upgradeLink("Upgrade to Pro")] : [],
        actionNote: note,
      };
    }
    return {
      title: "Free",
      chip: { tone: "plain", label: "Free" },
      priceLine: "$0 · one ebook on us",
      stateLine:
        "Write one complete ebook in any format and read it on screen. Pro turns your books into files you can export, sell and keep earning from.",
      actions: [
        ...(s.stripeOn ? [upgradeLink("Upgrade to Pro")] : []),
        <Link key="write" href="/create" className={s.stripeOn ? SECONDARY : PRIMARY}>
          Write your free ebook
        </Link>,
      ],
      actionNote: note,
    };
  }

  /* Pro, in every status that keeps it open. */
  const priceLine = s.tier ? `${N} credits a month · $${s.tier.price} a month` : "Monthly plan";
  const manage = s.stripeOn ? <ManageBillingButton key="manage" variant="secondary" label="Manage billing" /> : null;

  if (s.pastDue) {
    return {
      title: "Pro",
      chip: { tone: "danger", label: "Payment failed" },
      priceLine,
      stateLine: `We couldn't take your last payment. Update your payment method to keep Pro. Stripe retries automatically, and your credits come back as soon as a payment goes through.${
        s.cancelling && D ? ` Your plan is set to end on ${D}.` : ""
      }`,
      actions: s.stripeOn
        ? [
            <ManageBillingButton
              key="card"
              flow="payment_method_update"
              variant="primary"
              label="Update payment method"
            />,
            ...(s.cancelling ? [<ResumeButton key="resume" variant="secondary" renewsOn={D} />] : []),
          ]
        : [],
      actionNote: null,
    };
  }

  if (s.cancelling) {
    return {
      title: "Pro",
      chip: { tone: "neutral", label: s.periodEndShort ? `Ends ${s.periodEndShort}` : "Ending" },
      priceLine: s.tier ? `${N} credits a month · not renewing` : "Not renewing",
      stateLine: `Your plan is cancelled. You keep Pro and your ${formatCredits(s.balance)} credits${
        D ? ` until ${D}` : " until the end of this period"
      }, and you won't be charged again.`,
      actions: s.stripeOn ? [<ResumeButton key="resume" variant="primary" renewsOn={D} />] : [],
      actionNote: s.stripeOn
        ? s.tier
          ? `You keep your ${N}-credit tier. Nothing is charged today.`
          : "Nothing is charged today."
        : null,
    };
  }

  const startBook = (
    <Link key="start" href="/create" className={PRIMARY}>
      Start a book
    </Link>
  );
  const moreCredits = (
    <TabLink key="more" to="plan" hash="change-tier" className={PRIMARY}>
      Get more credits
    </TabLink>
  );
  /* The checkout banner carries "Start a book" while it shows: one honey button. */
  const primary = s.justPaid ? null : s.stripeOn && !s.topTier ? moreCredits : startBook;

  return {
    title: "Pro",
    chip: s.trialing ? { tone: "active", label: "Trial" } : { tone: "active", label: "Active" },
    priceLine,
    stateLine: s.trialing
      ? D
        ? `Your trial ends on ${D}.${s.tier ? ` Then $${s.tier.price} a month for ${N} credits.` : ""}`
        : "You're on a trial."
      : D
        ? `Renews on ${D}.${s.tier ? ` Your balance resets to ${N} credits that day.` : ""}`
        : "Renews every month.",
    actions: [primary, manage].filter(Boolean) as ReactNode[],
    actionNote: null,
  };
}

function Strip({ s }: { s: SettingsState }) {
  if (s.activating) return null;

  if (s.paid) {
    const translation = creditsTranslation(s.balance, {
      state: creditsState(s),
      periodEnd: s.periodEnd,
      tierCredits: s.tier?.credits ?? null,
    });
    return (
      <StripShell>
        <div className="min-w-0">
          <p className="font-display text-xl font-bold tabular-nums">
            {formatCredits(s.balance)}{" "}
            <span className="font-sans text-sm font-medium text-muted-foreground">
              {s.tier ? `of ${formatCredits(s.tier.credits)} credits left` : "credits left"}
            </span>
          </p>
          <CreditMeter balance={s.balance} total={s.tier?.credits ?? null} size="sm" className="mt-2 sm:w-72" />
          <p className="mt-2 text-[13px] text-muted-foreground">
            <span>{translation.text}</span>
            {translation.low ? <span className="font-medium text-foreground"> Running low.</span> : null}
          </p>
        </div>
        <TabLink to="credits" className={`${textLink} shrink-0 self-start sm:self-auto`}>
          See what they make →
        </TabLink>
      </StripShell>
    );
  }

  if (!s.freeBookUsed && !s.exPro && !s.incomplete) {
    return (
      <StripShell>
        <p className="text-sm">
          <span className="font-semibold">1 free ebook</span> ready to use
          <span className="mt-1 block text-[13px] text-muted-foreground">
            Any format, written in full. Exports, covers and coloring books come with Pro.
          </span>
        </p>
      </StripShell>
    );
  }

  const smallest = CREDIT_TIERS[0].credits;
  return (
    <StripShell>
      <p className="text-sm text-muted-foreground">
        Pro starts at {formatCredits(smallest)} credits a month: enough for up to{" "}
        {Math.floor(smallest / GUIDE_CREDITS)} How-To Guides.
      </p>
    </StripShell>
  );
}

function StripShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-t border-border bg-surface-warm px-5 py-5 sm:flex-row sm:items-end sm:justify-between sm:px-8">
      {children}
    </div>
  );
}

/** The plan at a glance: name, status, price, what happens next, one main action. */
export function PlanHero({ state, stripeSlot }: { state: SettingsState; stripeSlot?: ReactNode }) {
  const copy = heroCopy(state);
  return (
    <section
      aria-labelledby="plan-heading"
      className={`overflow-hidden rounded-2xl border bg-background shadow-sm ${state.pastDue ? "border-destructive/40" : "border-border"}`}
    >
      <div className="flex flex-col gap-6 p-5 sm:p-8 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2
              id="plan-heading"
              tabIndex={-1}
              className="scroll-mt-6 font-display text-2xl font-extrabold tracking-tight focus:outline-none sm:text-[1.75rem]"
            >
              {copy.title}
            </h2>
            <StatusChip tone={copy.chip.tone}>{copy.chip.label}</StatusChip>
          </div>
          <p className="mt-1 text-[15px] font-medium tabular-nums">{copy.priceLine}</p>
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-muted-foreground">{copy.stateLine}</p>
          {stripeSlot}
        </div>
        {copy.actions.length > 0 || copy.actionNote ? (
          <div className="flex w-full flex-col gap-2 md:w-auto md:shrink-0 md:items-end">
            {copy.actions.length > 0 ? <div className={actionGroup}>{copy.actions}</div> : null}
            {copy.actionNote ? (
              <p className="text-[13px] text-muted-foreground md:max-w-[16rem] md:text-right">{copy.actionNote}</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <Strip s={state} />
    </section>
  );
}
