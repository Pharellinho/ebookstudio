import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { CheckCircle2 } from "lucide-react";
import { getClientIp } from "@/lib/client-ip";
import { checkRateLimit, hashIp } from "@/lib/rate-limit";
import { ButtonLink } from "@/components/ui/button";
import { DEFAULT_TIER } from "@/lib/billing/plans";
import { site } from "@/lib/site";
import { confirmWaitlist } from "@/lib/waitlist";

export const metadata: Metadata = {
  // The root template adds "| EbookStudio" on its own.
  title: "Welcome",
  robots: { index: false, follow: false },
};

const STANDING_LIMIT = 30;
const STANDING_WINDOW_MS = 15 * 60 * 1000;

/**
 * Where links from the old pre-launch waitlist emails land. The waitlist and
 * its founding offer are over: the studio is open to everyone at the public
 * price. The page still confirms an email from an old link (harmless), then
 * says plainly what is true today. No founding rate, bonus credits or
 * referral rewards are promised here, because none of them exist.
 */
export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; confirm?: string }>;
}) {
  const { code, confirm } = await searchParams;

  const headerList = await headers();
  const ip = getClientIp(headerList);
  const rate = await checkRateLimit(`standing:${hashIp(ip)}`, {
    limit: STANDING_LIMIT,
    windowMs: STANDING_WINDOW_MS,
  });

  if (rate.ok && code && confirm) {
    await confirmWaitlist(code, confirm).catch(() => undefined);
  }

  return (
    <section className="relative overflow-hidden py-20 lg:py-24">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-56 left-1/2 size-[42rem] -translate-x-1/2 rounded-full bg-linear-to-b from-primary-soft to-transparent blur-3xl"
      />

      <div className="container-page relative mx-auto max-w-2xl text-center">
        <span className="inline-flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary-strong">
          <CheckCircle2 className="size-7" aria-hidden="true" />
        </span>

        <h1 className="mt-6 font-display text-4xl font-extrabold sm:text-5xl">
          The studio is open
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
          Create your account and your first book is free: written end to end
          and readable in full. When you are ready to export and sell, Pro
          starts at ${DEFAULT_TIER.price}/mo for {DEFAULT_TIER.credits} credits.
        </p>

        <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <ButtonLink href="/signup" size="lg">
            Create your account
          </ButtonLink>
          <Link href="/dashboard" className="text-sm font-semibold underline-offset-4 hover:underline">
            Already have an account? Open your dashboard
          </Link>
          <Link href="/pricing" className="text-sm font-semibold underline-offset-4 hover:underline">
            See pricing
          </Link>
        </div>

        <p className="mt-10 text-sm text-muted-foreground">
          A question? Write to{" "}
          <a href={`mailto:${site.contactEmail}`} className="font-semibold text-foreground underline-offset-4 hover:underline">
            {site.contactEmail}
          </a>
          .
        </p>
      </div>
    </section>
  );
}
