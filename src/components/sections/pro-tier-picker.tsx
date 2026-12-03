"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { BOOK_CREDITS, CREDIT_TIERS, DEFAULT_TIER } from "@/lib/billing/plans";
import { cn } from "@/lib/cn";

/**
 * Pro, shown as one large card for the chosen tier, then a grid of the six
 * tiers to pick from. Choosing a tier updates the card and its checkout
 * button. Rendered on the server with the default tier ($29 · 300), so
 * search engines and visitors without JavaScript see a real price.
 *
 * No "most popular" badge: there is no data behind one (project rule).
 */
export function ProPlans({ features }: { features: readonly string[] }) {
  const [credits, setCredits] = useState(DEFAULT_TIER.credits);
  const tier = CREDIT_TIERS.find((item) => item.credits === credits) ?? DEFAULT_TIER;
  const credit = (value: number) => value.toLocaleString("en-US");
  const leadMagnets = (value: number) => Math.floor(value / BOOK_CREDITS["lead-magnet"]);
  const guides = Math.floor(tier.credits / BOOK_CREDITS["how-to-guide"]);

  return (
    <div>
      <div className="relative mx-auto max-w-xl rounded-3xl border-2 border-primary bg-background px-6 pt-10 pb-8 text-center shadow-[0_18px_60px_-24px_var(--color-primary)] sm:px-10">
        <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-4 py-1.5 text-[0.7rem] font-bold uppercase tracking-[0.14em] text-on-primary">
          Every feature in every tier
        </span>
        <p className="text-sm font-bold uppercase tracking-[0.16em] text-primary-strong">Pro</p>
        <p className="mt-3 font-display text-6xl font-semibold tracking-[-0.04em]">
          ${tier.price}
          <span className="ml-1 text-lg font-medium tracking-normal text-muted-foreground">/mo</span>
        </p>
        <p className="mt-2 text-lg font-medium">{credit(tier.credits)} credits every month</p>
        <p className="mt-1 text-sm text-muted-foreground">
          About {leadMagnets(tier.credits)} lead magnets or {guides} how-to guides a month
        </p>

        <ul className="mx-auto mt-7 max-w-sm space-y-3 text-left">
          {features.map((feature) => (
            <li key={feature} className="flex items-start gap-3">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-soft">
                <Check className="size-3 text-primary-strong" aria-hidden="true" />
              </span>
              <span className="text-[0.95rem]">{feature}</span>
            </li>
          ))}
        </ul>

        <Link
          href={`/upgrade?credits=${tier.credits}`}
          prefetch={false}
          className="mt-8 inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-6 py-4 text-base font-bold tracking-tight text-on-primary transition-colors duration-200 hover:bg-primary-strong"
        >
          Get Pro · ${tier.price}/mo
          <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
        </Link>
        <p className="mt-3 text-xs text-muted-foreground">
          Billed monthly · move up a tier anytime (prorated) · cancel anytime
        </p>
      </div>

      <div className="mx-auto mt-8 max-w-3xl rounded-3xl border border-border bg-background p-5 sm:p-8">
        <p className="text-center text-sm font-bold uppercase tracking-[0.16em] text-muted-foreground">
          Pro plans
        </p>
        <p id="pro-plans-help" className="mt-1.5 text-center text-sm text-muted-foreground">
          Pick the monthly credits that fit you, then subscribe.
        </p>
        <div
          role="radiogroup"
          aria-label="Credits every month"
          aria-describedby="pro-plans-help"
          className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4"
        >
          {CREDIT_TIERS.map((item) => {
            const selected = item.credits === tier.credits;
            return (
              <button
                key={item.credits}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setCredits(item.credits)}
                className={cn(
                  "cursor-pointer rounded-2xl border-2 px-3 py-4 text-center transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground sm:py-5",
                  selected
                    ? "border-primary bg-surface-warm"
                    : "border-border bg-background hover:border-primary/50",
                )}
              >
                <span className="block font-display text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">
                  ${item.price}
                  <span className="ml-0.5 text-sm font-medium tracking-normal text-muted-foreground">/mo</span>
                </span>
                <span className="mt-1 block text-sm font-bold text-primary-strong">
                  {credit(item.credits)} credits
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  ≈ {leadMagnets(item.credits)} lead magnets
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
