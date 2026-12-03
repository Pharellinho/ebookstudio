"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { BOOK_CREDITS, CREDIT_TIERS, DEFAULT_TIER } from "@/lib/billing/plans";
import { cn } from "@/lib/cn";

/**
 * The Pro card's price block: pick how many credits a month, see the price
 * and roughly what it writes, and go to checkout for exactly that tier.
 * Rendered on the server with the default tier ($29 · 300), so search
 * engines and visitors without JavaScript see a real price.
 */
export function ProTierPicker({ highlight = true }: { highlight?: boolean }) {
  const [credits, setCredits] = useState(DEFAULT_TIER.credits);
  const tier = CREDIT_TIERS.find((item) => item.credits === credits) ?? DEFAULT_TIER;
  const leadMagnets = Math.floor(tier.credits / BOOK_CREDITS["lead-magnet"]);
  const guides = Math.floor(tier.credits / BOOK_CREDITS["how-to-guide"]);

  return (
    <div>
      <p className="mt-4 font-display text-4xl font-semibold tracking-[-0.03em]">
        ${tier.price}
        <span className="text-base font-medium text-muted-foreground">/mo</span>
      </p>
      <label className="mt-3 block text-sm font-medium" htmlFor="pro-tier">
        Credits every month
      </label>
      <select
        id="pro-tier"
        value={credits}
        onChange={(event) => setCredits(Number(event.target.value))}
        className="mt-1.5 w-full cursor-pointer rounded-xl border border-border bg-background px-3 py-2.5 text-sm font-semibold outline-none focus:border-foreground"
      >
        {CREDIT_TIERS.map((item) => (
          <option key={item.credits} value={item.credits}>
            {item.credits.toLocaleString("en-US")} credits · ${item.price}/mo
          </option>
        ))}
      </select>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        About {leadMagnets} lead magnets or {guides} how-to guides a month.
      </p>
      <Link
        href={`/upgrade?credits=${tier.credits}`}
        prefetch={false}
        className={cn(
          "mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-center text-sm font-semibold tracking-tight transition-colors duration-200",
          highlight
            ? "bg-foreground text-background hover:bg-foreground/85"
            : "border border-border bg-background text-foreground hover:border-foreground/30 hover:bg-surface-warm",
        )}
      >
        Get Pro · {tier.credits.toLocaleString("en-US")} credits
        <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
      </Link>
      <p className="mt-2.5 text-center text-xs text-muted-foreground">
        Move up a tier anytime (prorated), cancel anytime.
      </p>
    </div>
  );
}
