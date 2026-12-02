import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@clerk/nextjs/server";
import { AlertCircle, Info } from "lucide-react";
import { getCurrentProfile } from "@/lib/auth/session";
import { creditActivity } from "@/lib/billing/credits";
import { loadBillingDetails } from "@/lib/billing/details";
import { formatDate, hoursUntil } from "@/lib/billing/format";
import { tierFor } from "@/lib/billing/plans";
import { stripeConfigured } from "@/lib/billing/stripe";
import { readBilling, syncCheckoutSession, type Billing } from "@/lib/billing/subscription";
import { AccountPanel, type AccountUser } from "@/components/app/settings/account-panel";
import {
  HeroStripeSlot,
  InvoicesCard,
  InvoicesSkeleton,
  LadderGate,
  LadderSkeleton,
  PaymentCard,
  PaymentSkeleton,
} from "@/components/app/settings/billing-details";
import { CheckoutBanner } from "@/components/app/settings/checkout-banner";
import { CreditsPanel, type ActivityResult } from "@/components/app/settings/credits-panel";
import { Notice } from "@/components/app/settings/notice";
import { PlanHero } from "@/components/app/settings/plan-hero";
import { RefreshButton } from "@/components/app/settings/refresh-button";
import { InlineNote, SettingsCard } from "@/components/app/settings/settings-card";
import { SettingsTabs, type TabId } from "@/components/app/settings/settings-tabs";
import type { SettingsState } from "@/components/app/settings/state";
import { TierLadder } from "@/components/app/settings/tier-ladder";
import { ManageBillingButton } from "@/components/app/manage-billing-button";

export const metadata: Metadata = {
  title: "Settings",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/account">;

const TAB_IDS: readonly TabId[] = ["plan", "credits", "account"];
const ENDED_STATUSES = new Set(["canceled", "unpaid", "incomplete_expired"]);

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function BillingErrorNotice() {
  return (
    <Notice
      tone="info"
      icon={AlertCircle}
      title="We couldn't load your plan right now"
      action={<RefreshButton />}
    >
      Your plan and credits are safe. This is a temporary problem on our side.
    </Notice>
  );
}

export default async function SettingsPage({ searchParams }: Props) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  const sp = await searchParams;
  const checkout = first(sp.checkout);
  const sessionId = first(sp.session_id);
  const wantedTier = Number(first(sp.tier));
  const preselect = Number.isFinite(wantedTier) && tierFor(wantedTier) ? wantedTier : null;
  const askedTab = first(sp.tab);
  const initialTab: TabId = preselect
    ? "plan"
    : TAB_IDS.includes(askedTab as TabId)
      ? (askedTab as TabId)
      : "plan";

  const stripeOn = stripeConfigured();

  /* The strict read: a database hiccup must say "couldn't load", never
     show a paying account as Free with an upgrade button. */
  let billing: Billing | null = null;
  try {
    billing = await readBilling(profile.id);
  } catch (error) {
    console.error("settings: billing read failed", error);
  }

  /* Back from Stripe with the session id still here: /api/billing/return
     could not apply it, so try once more on each render (the activating
     banner re-renders every few seconds). Any failure is left to the webhook. */
  if (checkout === "success" && sessionId && stripeOn) {
    try {
      if (await syncCheckoutSession(sessionId, profile.id)) billing = await readBilling(profile.id);
    } catch (error) {
      console.error("checkout return sync failed", error);
    }
  }

  const status = billing?.subscriptionStatus ?? null;
  const tier = billing?.creditsTier ? tierFor(billing.creditsTier) : null;
  const paid = billing?.plan === "pro";
  const cancelling = paid && Boolean(billing?.cancelAtPeriodEnd);
  const justBack = checkout === "success" && billing !== null;

  const state: SettingsState = {
    paid,
    cancelling,
    pastDue: paid && status === "past_due",
    trialing: paid && status === "trialing",
    exPro: !paid && Boolean(billing?.stripeCustomerId) && status !== null && ENDED_STATUSES.has(status),
    incomplete: !paid && status === "incomplete",
    activating: justBack && !paid,
    justPaid: justBack && paid,
    renewingSoon: paid && (hoursUntil(billing?.currentPeriodEnd) ?? 99) < 2,
    stripeOn,
    hasCustomer: Boolean(billing?.stripeCustomerId),
    topTier: tier?.credits === 2000,
    tier,
    balance: billing?.creditsBalance ?? 0,
    freeBookUsed: billing?.freeBookUsed ?? false,
    status,
    periodEnd: formatDate(billing?.currentPeriodEnd),
    periodEndShort: formatDate(billing?.currentPeriodEnd, { short: true }),
    preselect,
  };

  /* Stripe's side streams in: never awaited here, each block awaits it in
     its own Suspense, and the promise is cached for the whole request. */
  const detailsPromise =
    stripeOn && billing?.stripeCustomerId
      ? loadBillingDetails(
          billing.stripeCustomerId,
          billing.stripeSubscriptionId,
          billing.subscriptionStatus,
          billing.cancelAtPeriodEnd,
        )
      : null;

  const activity: ActivityResult =
    billing && (paid || billing.stripeCustomerId)
      ? await creditActivity(profile.id, { limit: 50, currentTier: tier?.credits ?? null }).then(
          (items) => ({ ok: true as const, items }),
          (error) => {
            console.error("settings: activity read failed", error);
            return { ok: false as const };
          },
        )
      : null;

  let user: AccountUser;
  try {
    const clerkUser = await currentUser();
    const primary = clerkUser?.primaryEmailAddress?.emailAddress ?? profile.email;
    user = {
      name: clerkUser?.fullName ?? profile.displayName,
      email: primary,
      imageUrl: clerkUser?.imageUrl ?? profile.imageUrl,
      createdAt: clerkUser?.createdAt ?? null,
      extraEmails: (clerkUser?.emailAddresses ?? [])
        .map((address) => address.emailAddress)
        .filter((address) => address && address !== primary),
      providers: (clerkUser?.externalAccounts ?? []).map((account) => ({
        provider: account.provider,
        email: account.emailAddress || null,
      })),
      passwordEnabled: clerkUser?.passwordEnabled ?? false,
      twoFactorEnabled: clerkUser?.twoFactorEnabled ?? false,
      securityKnown: Boolean(clerkUser),
    };
  } catch (error) {
    console.error("settings: sign-in account read failed", error);
    user = {
      name: profile.displayName,
      email: profile.email,
      imageUrl: profile.imageUrl,
      createdAt: null,
      extraEmails: [],
      providers: [],
      passwordEnabled: false,
      twoFactorEnabled: false,
      securityKnown: false,
    };
  }

  /* ── Plan & billing ─────────────────────────────────────────────────── */

  let topNotice: ReactNode = null;
  if (!billing) topNotice = <BillingErrorNotice />;
  else if (checkout === "success") {
    topNotice = (
      <CheckoutBanner
        state={paid ? "active" : "activating"}
        credits={tier?.credits ?? null}
        primaryAction={!cancelling && !state.pastDue}
      />
    );
  } else if (!stripeOn) {
    topNotice = (
      <Notice tone="info" icon={Info} title="Billing isn't set up in this environment">
        Plans and credits come from the database. Payments, cards and invoices need Stripe keys.
      </Notice>
    );
  }

  const showLadder = billing !== null && stripeOn && !state.activating;
  const showPayment = billing !== null && stripeOn && state.hasCustomer && paid;
  const showInvoices = billing !== null && stripeOn && state.hasCustomer && !state.activating;
  const showCancelLine = paid && stripeOn && !cancelling && !state.pastDue;

  const planPanel = billing ? (
    <>
      {topNotice}
      <PlanHero
        state={state}
        stripeSlot={
          detailsPromise && paid ? (
            <Suspense fallback={null}>
              <HeroStripeSlot promise={detailsPromise} />
            </Suspense>
          ) : null
        }
      />

      {showLadder ? (
        paid ? (
          state.topTier ? (
            <SettingsCard
              id="change-tier"
              title="Change your monthly credits"
              description="Every tier opens the same features. Only your monthly credits change."
            >
              <InlineNote>
                You&apos;re on the largest tier, 2,000 credits a month. Need more? Send us a note through Feedback in
                the sidebar.
              </InlineNote>
            </SettingsCard>
          ) : (
            <SettingsCard
              id="change-tier"
              title="Change your monthly credits"
              description="Every tier opens the same features. Only your monthly credits change."
              footer={
                state.pastDue || cancelling ? undefined : (
                <span id="tier-help">
                  Upgrades start today: you pay the difference for the days left in this cycle, and the extra credits
                  land in your balance right away. To move down a tier, send us a note through Feedback before your
                  renewal.
                </span>
                )
              }
            >
              <Suspense fallback={<LadderSkeleton />}>
                <LadderGate
                  promise={detailsPromise}
                  current={tier?.credits ?? null}
                  preselect={preselect}
                  periodEnd={state.periodEnd}
                  baseBlock={state.pastDue ? "past_due" : cancelling ? "cancelling" : null}
                  renewingSoon={state.renewingSoon}
                />
              </Suspense>
            </SettingsCard>
          )
        ) : (
          <div id="change-tier">
            <SettingsCard
              id="choose-tier"
              title="Choose your monthly credits"
              description="One Pro plan in six sizes. Every size unlocks exports, the cover studio and coloring books."
            >
              <TierLadder
                mode="free"
                current={null}
                preselect={preselect}
                periodEnd={null}
                blocked={null}
                pendingUrl={null}
              />
            </SettingsCard>
          </div>
        )
      ) : null}

      {showPayment ? (
        <Suspense fallback={<PaymentSkeleton />}>
          <PaymentCard
            promise={detailsPromise}
            tierPrice={tier?.price ?? null}
            periodEnd={state.periodEnd}
            cancelling={cancelling}
            pastDue={state.pastDue}
          />
        </Suspense>
      ) : null}

      {showInvoices ? (
        <Suspense fallback={<InvoicesSkeleton />}>
          <InvoicesCard promise={detailsPromise} />
        </Suspense>
      ) : null}

      {showCancelLine ? (
        <p className="px-1 text-[13px] text-muted-foreground">
          Want to stop Pro? You keep your credits and every Pro feature
          {state.periodEnd ? ` until ${state.periodEnd}` : " until the end of this period"}, and you won&apos;t be
          charged again.{" "}
          <ManageBillingButton flow="subscription_cancel" variant="link" label="Cancel plan" />
        </p>
      ) : null}
    </>
  ) : (
    <BillingErrorNotice />
  );

  const creditsPanel = billing ? <CreditsPanel state={state} activity={activity} /> : <BillingErrorNotice />;

  return (
    <div className="mx-auto w-full max-w-4xl pb-16">
      <header className="mb-6 sm:mb-8">
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Settings</h1>
        <p className="mt-2 text-[15px] text-muted-foreground">Your plan, your credits and your account, in one place.</p>
      </header>
      <SettingsTabs
        initialTab={initialTab}
        badge={paid ? state.balance : null}
        panels={{
          plan: planPanel,
          credits: creditsPanel,
          account: <AccountPanel user={user} state={state} billingKnown={billing !== null} />,
        }}
      />
    </div>
  );
}
