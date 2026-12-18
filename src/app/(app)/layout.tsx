import { redirect } from "next/navigation";
import { after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { AccountSetupError } from "@/components/app/account-setup-error";
import { AppSidebar } from "@/components/app/sidebar";
import { isTemporarySetupFailure, profileSetupFailure } from "@/lib/auth/profile";
import { getCurrentProfile } from "@/lib/auth/session";
import { sendAccountAlert } from "@/lib/email";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { userId } = await auth();
  if (!userId) {
    redirect("/login");
  }

  const profile = await getCurrentProfile();
  if (!profile) {
    /* Signed in with Clerk, but no Supabase profile could be loaded or
       created (database unreachable, Clerk user without an email, ...).
       Redirecting to /login here loops forever: /login sees a signed-in
       user and sends them straight back. Stop and say so instead. */
    const failure = profileSetupFailure();
    const reason = failure.reason ?? "unavailable";
    /* The founder hears about it the same day (logs last about an hour).
       Production only: preview deployments share this database but sign in
       through Clerk's test instance, so their collisions are not real users. */
    if (process.env.VERCEL_ENV === "production") {
      after(() =>
        sendAccountAlert({ clerkUserId: userId, email: failure.email, reason, detail: failure.detail }),
      );
    }
    return <AccountSetupError temporary={isTemporarySetupFailure(reason)} />;
  }

  /* Deleting the account while Pro still renews would leave Stripe charging
     someone who can no longer sign in to stop it. Clerk's "Delete account"
     section shows up in two places: the Profile page, and the "Manage
     account" window opened from the avatar in the sidebar, which is on every
     app page. This rule hides it in both until the plan is cancelled (it then
     ends on its own date). It is a global rule on Clerk's own class name
     because the window is drawn outside this layout. */
  const renewing = profile.billing.plan !== "free" && !profile.billing.cancelAtPeriodEnd;

  /* Column on phones (sidebar on top, content below), row from lg. Without
     `flex-col` the full-width sidebar sat beside the content and pushed every
     signed-in page off the right edge of a phone screen. */
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f5f1] lg:h-dvh lg:flex-row lg:overflow-hidden">
      {renewing ? <style>{".cl-profileSection__danger{display:none !important}"}</style> : null}
      <a
        href="#app-main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-on-primary"
      >
        Skip to content
      </a>
      <AppSidebar
        displayName={profile.displayName}
        email={profile.email}
        plan={profile.billing.plan}
        credits={profile.billing.creditsBalance}
        freeBookUsed={profile.billing.freeBookUsed}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <main id="app-main" className="flex-1 overflow-y-auto p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
