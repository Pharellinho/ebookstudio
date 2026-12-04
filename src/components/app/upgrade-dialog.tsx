"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Crown, X, Zap } from "lucide-react";
import { CREDIT_TIERS, DEFAULT_TIER } from "@/lib/billing/plans";
import { formats } from "@/lib/content";
import { cn } from "@/lib/cn";

/**
 * Every "Get Pro" button in the app opens this dialog instead of going
 * straight to a $29 checkout: it shows what a tier's credits buy, lets the
 * author pick any of the six tiers, then opens Stripe Checkout for that
 * tier (/upgrade?credits=…). Without JavaScript the trigger is still a
 * link to /upgrade, the full plan chooser.
 */
export function UpgradeTrigger({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [credits, setCredits] = useState(DEFAULT_TIER.credits);
  const tier = CREDIT_TIERS.find((item) => item.credits === credits) ?? DEFAULT_TIER;
  const fmt = (value: number) => value.toLocaleString("en-US");

  return (
    <>
      <a
        href="/upgrade"
        aria-haspopup="dialog"
        className={className}
        onClick={(event) => {
          if (!dialog.current) return;
          event.preventDefault();
          dialog.current.showModal();
        }}
      >
        {children}
      </a>

      <dialog
        ref={dialog}
        aria-labelledby="upgrade-dialog-title"
        onClick={(event) => {
          // A click on the backdrop (the dialog element itself) closes it.
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-3xl border border-border bg-surface-warm p-0 text-foreground shadow-2xl backdrop:bg-foreground/50"
      >
        <div className="relative bg-primary px-6 pt-8 pb-7 text-center text-on-primary">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Close"
            className="absolute top-4 right-4 flex size-9 cursor-pointer items-center justify-center rounded-full bg-background/70 text-foreground hover:bg-background"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
          <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-background/30">
            <Crown className="size-7" aria-hidden="true" />
          </span>
          <h2 id="upgrade-dialog-title" className="mt-4 font-display text-2xl font-extrabold tracking-tight">
            Get Pro
          </h2>
          <p className="mt-1 text-sm font-semibold">
            ${tier.price}/mo · {fmt(tier.credits)} credits/month
          </p>
        </div>

        <div className="px-5 pt-5 pb-6 sm:px-6">
          <div role="radiogroup" aria-label="Credits every month" className="grid grid-cols-3 gap-2">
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
                    "cursor-pointer rounded-xl border-2 px-2 py-2 text-center transition-colors",
                    selected ? "border-primary bg-background" : "border-border bg-background/60 hover:border-primary/50",
                  )}
                >
                  <span className="block text-sm font-extrabold">${item.price}</span>
                  <span className="block text-[11px] font-semibold text-muted-foreground">
                    {fmt(item.credits)} credits
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-4 rounded-2xl border border-border bg-background p-4">
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
              With {fmt(tier.credits)} credits you can create
            </p>
            <ul className="mt-3 flex flex-wrap gap-2">
              {formats.map((format) => (
                <li
                  key={format.slug}
                  className="rounded-lg border border-border bg-surface-warm px-2.5 py-1 text-xs font-medium"
                >
                  <span className="font-extrabold text-primary-strong">
                    {Math.floor(tier.credits / format.credits)}x
                  </span>{" "}
                  {format.name}
                </li>
              ))}
            </ul>
          </div>

          <Link
            href={`/upgrade?credits=${tier.credits}`}
            prefetch={false}
            onClick={() => dialog.current?.close()}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-primary px-5 py-3.5 text-base font-extrabold text-on-primary transition-colors hover:bg-primary-strong"
          >
            <Zap className="size-4" aria-hidden="true" />
            Upgrade to Pro · ${tier.price}/mo
          </Link>
          <Link
            href="/pricing"
            onClick={() => dialog.current?.close()}
            className="mt-3 flex items-center justify-center gap-1 text-sm font-semibold text-primary-strong underline-offset-4 hover:underline"
          >
            Compare all plans
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Secure checkout via Stripe. Move up anytime, cancel anytime.
          </p>
        </div>
      </dialog>
    </>
  );
}
