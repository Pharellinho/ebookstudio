import Link from "next/link";
import { ArrowRight, Lock } from "lucide-react";
import { DEFAULT_TIER } from "@/lib/billing/plans";
import { UpgradeTrigger } from "@/components/app/upgrade-dialog";

/**
 * The wall a free account meets where a plan is needed: exports, the
 * coloring studio, a second book. One line on what opens, one button to
 * the checkout, one link to compare. No credit counts, no fine print.
 */
export function UpgradePanel({ title, body }: { title: string; body: string }) {
  const price = DEFAULT_TIER.price;
  return (
    <section className="rounded-2xl border-2 border-dashed border-primary/50 bg-primary-soft/50 p-6">
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-primary-strong">
        <Lock className="size-3" aria-hidden="true" />
        Comes with Pro
      </p>
      <p className="mt-1 font-display text-lg font-semibold">{title}</p>
      <p className="mt-2 max-w-xl text-sm text-muted-foreground">{body}</p>
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <UpgradeTrigger
          className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-extrabold text-on-primary hover:bg-primary-strong"
        >
          Get Pro · from ${price}/mo
          <ArrowRight className="size-4" aria-hidden="true" />
        </UpgradeTrigger>
        <Link href="/pricing" className="text-sm font-semibold underline-offset-4 hover:underline">
          Compare plans
        </Link>
      </div>
    </section>
  );
}
