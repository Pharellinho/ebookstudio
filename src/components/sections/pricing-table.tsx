import Link from "next/link";
import { ArrowRight, Check, CreditCard, ShieldCheck, Zap } from "lucide-react";
import { freeFeatures, proFeatures } from "@/lib/content";
import { COVER_RUN_CREDITS, DEFAULT_TIER } from "@/lib/billing/plans";
import { ProTierPicker } from "@/components/sections/pro-tier-picker";

/* The free column signs people up for their free book; the Pro column goes
   to /upgrade with the chosen credit tier, which asks for a sign-in if
   needed and then opens the Stripe checkout for that tier. */
const SIGNUP_LABEL = "Start free — your first book is on us";
const FREE_LINE =
  "Your first book is free. You only pay when you're ready to export and sell it.";

/* The "quick math" paragraph on /pricing, on the same terms as our KDP
   royalty calculator: what the author keeps per copy, never the list price.
   $9.99 is the top of Amazon's 70% band (above it KDP pays 35%), and Amazon
   takes a delivery fee of $0.15 per MB, here for a 2 MB file. It used to
   count the whole $14.99 list price as earnings, about three times what KDP
   actually pays at that price. */
const SAMPLE_COPY_PRICE = 9.99;
const SAMPLE_ROYALTY_RATE = 0.7;
const SAMPLE_DELIVERY_FEE = 2 * 0.15;
const ROYALTY_PER_COPY = SAMPLE_COPY_PRICE * SAMPLE_ROYALTY_RATE - SAMPLE_DELIVERY_FEE;
/* The Pro list from content.ts, plus what the credits model guarantees:
   a fresh allowance every paid month and paid regeneration. Nothing here
   may say "unlimited": exports are rate-limited. */
const PRO_FEATURES = [
  ...proFeatures,
  `Extra cover runs: 3 new covers for ${COVER_RUN_CREDITS} credits`,
  "Regenerate a chapter or a whole ebook",
  "Credits refresh every month",
];
const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

const trustBadges = [
  {
    icon: Zap,
    title: "Instant access",
    body: "Your credits unlock the moment you subscribe. Start publishing today.",
  },
  {
    icon: CreditCard,
    title: "Cancel anytime",
    body: "No contracts and no lock-in. Move up a tier anytime (prorated), cancel anytime from your account.",
  },
  {
    icon: ShieldCheck,
    title: "Commercial rights",
    body: "You own what you generate. Sell it on KDP, Etsy or your own site.",
  },
];

function FeatureList({ items }: { items: readonly string[] }) {
  return (
    <ul className="mt-6 space-y-2.5">
      {items.map((feature) => (
        <li key={feature} className="flex items-start gap-2.5">
          <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-soft">
            <Check className="size-3 text-primary-strong" aria-hidden="true" />
          </span>
          <span className="text-sm text-muted-foreground">{feature}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Free and Pro, side by side. Pro is one plan in six credit tiers, picked
 * in place. Shared by /pricing (full version, with the trust badges and the
 * quick math) and the landing page (`compact`).
 */
export function PricingTable({ compact = false }: { compact?: boolean }) {
  const copiesToCover = Math.ceil(DEFAULT_TIER.price / ROYALTY_PER_COPY);
  const leftAfterTen = Math.floor(10 * ROYALTY_PER_COPY - DEFAULT_TIER.price);

  return (
    <div>
      <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2 md:items-stretch">
        <div className="relative flex flex-col rounded-3xl border border-border bg-background p-7 shadow-sm">
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">Free</p>
          <p className="mt-4 font-display text-4xl font-semibold tracking-[-0.03em]">Free</p>
          <p className="mt-2 text-sm font-medium">No card required</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            One complete book. Read it all on screen; exports come with Pro.
          </p>
          <FeatureList items={freeFeatures} />
          <Link
            href="/signup"
            className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-full border border-border bg-background px-5 py-3 text-center text-sm font-semibold tracking-tight text-foreground transition-colors duration-200 hover:border-foreground/30 hover:bg-surface-warm md:mt-auto"
          >
            {SIGNUP_LABEL}
            <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>

        <div className="relative flex flex-col rounded-3xl border border-primary bg-background p-7 shadow-lg">
          <span className="absolute -top-3 left-7 rounded-full bg-primary-soft px-3 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-primary-strong">
            Every feature, your choice of credits
          </span>
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">Pro</p>
          <ProTierPicker />
          <FeatureList items={PRO_FEATURES} />
        </div>
      </div>

      <p className="mx-auto mt-8 max-w-xl text-center text-sm leading-relaxed text-muted-foreground">
        {FREE_LINE}
      </p>

      {compact ? (
        <p className="mt-4 text-center text-sm">
          <Link
            href="/pricing"
            className="font-semibold text-foreground underline-offset-4 hover:underline"
          >
            See what each book costs in credits →
          </Link>
        </p>
      ) : (
        <>
          <div className="mt-10 grid gap-5 sm:grid-cols-3">
            {trustBadges.map((badge) => (
              <div
                key={badge.title}
                className="rounded-2xl border border-border bg-surface p-5 text-center"
              >
                <span className="inline-flex size-10 items-center justify-center rounded-xl bg-primary-soft text-primary-strong">
                  <badge.icon className="size-5" aria-hidden="true" />
                </span>
                <h3 className="mt-4 font-display text-sm font-bold">
                  {badge.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {badge.body}
                </p>
              </div>
            ))}
          </div>

          <p className="mx-auto mt-8 max-w-2xl rounded-2xl bg-primary-soft px-6 py-4 text-center text-sm leading-relaxed text-foreground">
            <span className="font-bold">Quick math:</span> a ${SAMPLE_COPY_PRICE} Kindle
            ebook earns about ${ROYALTY_PER_COPY.toFixed(2)} a copy on Amazon
            KDP&apos;s 70% royalty plan, after its delivery fee.{" "}
            {(NUMBER_WORDS[copiesToCover] ?? String(copiesToCover)).replace(/^./, (letter) => letter.toUpperCase())}{" "}
            sales cover Pro at ${DEFAULT_TIER.price}; ten leave about $
            {leftAfterTen} after the subscription.{" "}
            <Link
              href="/tools/kdp-royalty-calculator"
              className="font-semibold underline underline-offset-4"
            >
              Run your own numbers
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}
