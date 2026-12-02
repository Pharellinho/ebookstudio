import { SignOutButton } from "@clerk/nextjs";
import { monthYear } from "@/lib/billing/format";
import { AccountButton } from "@/components/app/settings/account-actions";
import { SettingsCard } from "@/components/app/settings/settings-card";
import { TabLink } from "@/components/app/settings/settings-tabs";
import type { SettingsState } from "@/components/app/settings/state";
import { StatusChip } from "@/components/app/settings/status-chip";
import { btnDanger, btnSecondary, btnSmall, textLink } from "@/components/app/settings/ui";

/** The signed-in person, read on the server and reduced to plain data. */
export type AccountUser = {
  name: string | null;
  email: string;
  imageUrl: string | null;
  /** Milliseconds since epoch, or null. */
  createdAt: number | null;
  extraEmails: string[];
  providers: { provider: string; email: string | null }[];
  passwordEnabled: boolean;
  twoFactorEnabled: boolean;
  /** False when the sign-in provider could not be reached: security rows are hidden. */
  securityKnown: boolean;
};

const PROVIDERS: Record<string, string> = { google: "Google", apple: "Apple", github: "GitHub" };

function providerName(raw: string): string {
  const key = raw.replace(/^oauth_/, "");
  return PROVIDERS[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}

function initials(name: string | null, email: string): string {
  const source = name?.trim() || email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

const ROW = "grid gap-1 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)] sm:items-center sm:gap-4 sm:px-6";

function Profile({ user }: { user: AccountUser }) {
  const since = monthYear(user.createdAt);
  return (
    <SettingsCard
      id="profile"
      title="Profile"
      description="How you appear in EbookStudio."
      footer="Your name and photo are managed with your sign-in account."
      footerAction={<AccountButton action="profile" label="Edit profile" className={btnSecondary} />}
    >
      <div className="flex items-center gap-4">
        {user.imageUrl ? (
          // Clerk's avatar host is allowed by the CSP; next/image would need a remote pattern for it.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={user.imageUrl}
            alt=""
            width={56}
            height={56}
            className="size-14 shrink-0 rounded-full object-cover ring-1 ring-border"
          />
        ) : (
          <span
            className="grid size-14 shrink-0 place-items-center rounded-full bg-primary-soft font-display text-lg font-bold"
            aria-hidden="true"
          >
            {initials(user.name, user.email)}
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold">{user.name || "Your name"}</p>
          <p className="truncate text-sm text-muted-foreground">{user.email}</p>
          {since ? <p className="mt-0.5 text-[13px] text-muted-foreground">Member since {since}</p> : null}
        </div>
      </div>
    </SettingsCard>
  );
}

function Security({ user }: { user: AccountUser }) {
  const firstProvider = user.providers[0] ? providerName(user.providers[0].provider) : null;
  return (
    <SettingsCard
      id="security"
      title="Sign-in & security"
      description="How you get into your account."
      flush
      footer="Passwords, two-step verification and signed-in devices are managed by our sign-in provider."
      footerAction={<AccountButton action="security" label="Manage security" className={btnSecondary} />}
    >
      <dl className="divide-y divide-border">
        <div className={ROW}>
          <dt className="text-sm font-semibold">Email</dt>
          <dd className="min-w-0 text-sm">
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="truncate">{user.email}</span>
              <StatusChip tone="plain">Primary</StatusChip>
            </span>
            {user.extraEmails.map((email) => (
              <span key={email} className="block truncate text-[13px] text-muted-foreground">
                {email}
              </span>
            ))}
          </dd>
        </div>
        {user.securityKnown
          ? user.providers.map((account) => (
              <div key={`${account.provider}-${account.email ?? ""}`} className={ROW}>
                <dt className="text-sm font-semibold">{providerName(account.provider)}</dt>
                <dd className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                  {account.email ? <span className="truncate">{account.email}</span> : null}
                  <StatusChip tone="active">Connected</StatusChip>
                </dd>
              </div>
            ))
          : null}
        {user.securityKnown ? (
          <>
            <div className={ROW}>
              <dt className="text-sm font-semibold">Password</dt>
              <dd className="text-sm">
                {user.passwordEnabled ? (
                  "Set"
                ) : (
                  <span className="text-muted-foreground">
                    {firstProvider
                      ? `Not set. You sign in with ${firstProvider}.`
                      : "Not set. You sign in with an email code."}
                  </span>
                )}
              </dd>
            </div>
            <div className={ROW}>
              <dt className="text-sm font-semibold">Two-step verification</dt>
              <dd className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
                {user.twoFactorEnabled ? (
                  <StatusChip tone="active">On</StatusChip>
                ) : (
                  <>
                    <StatusChip tone="plain">Off</StatusChip>
                    <span className="text-[13px] text-muted-foreground"> · Adds a code from your phone at sign-in</span>
                  </>
                )}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
    </SettingsCard>
  );
}

function Session({ email }: { email: string }) {
  return (
    <SettingsCard
      id="session"
      title="Session"
      footerAction={
        <SignOutButton redirectUrl="/">
          <button type="button" className={btnSmall}>
            Sign out
          </button>
        </SignOutButton>
      }
    >
      <p className="text-sm text-muted-foreground">
        You&apos;re signed in as <span className="break-all font-medium text-foreground">{email}</span>.
      </p>
    </SettingsCard>
  );
}

function DeleteAccount({ state, billingKnown }: { state: SettingsState; billingKnown: boolean }) {
  if (!billingKnown) {
    return (
      <SettingsCard id="delete" title="Delete account" tone="danger">
        <p className="text-sm leading-relaxed text-muted-foreground">
          We couldn&apos;t check your plan just now, so deleting is paused. Reload this page in a minute.
        </p>
      </SettingsCard>
    );
  }
  /* Deleting while Pro still renews would leave Stripe billing someone who
     can no longer sign in to stop it (the layout also hides Clerk's own
     delete section in that case). */
  const renewing = state.paid && !state.cancelling;
  if (renewing) {
    return (
      <SettingsCard
        id="delete"
        title="Delete account"
        tone="danger"
        footerAction={
          <TabLink to="plan" hash="plan-heading" className={textLink}>
            Go to Plan &amp; billing
          </TabLink>
        }
      >
        <p className="text-sm leading-relaxed text-muted-foreground">
          You have an active Pro plan, so your account can&apos;t be deleted yet. Cancel Pro first: you keep Pro
          {state.periodEnd ? ` until ${state.periodEnd}` : " until the end of this period"}, then you can delete your
          account here.
        </p>
      </SettingsCard>
    );
  }
  return (
    <SettingsCard
      id="delete"
      title="Delete account"
      tone="danger"
      footerAction={<AccountButton action="security" label="Delete account…" className={btnDanger} />}
    >
      <p className="text-sm leading-relaxed text-muted-foreground">
        This closes your account for good. You won&apos;t be able to sign in, open your books or download your
        exports again, so download anything you want to keep first. This can&apos;t be undone.
        {state.cancelling
          ? ` Deleting your account also ends your Pro plan right away${state.periodEnd ? `, before ${state.periodEnd}` : ""}.`
          : null}
      </p>
    </SettingsCard>
  );
}

/** The Account tab: who you are, how you sign in, and the way out. */
export function AccountPanel({
  user,
  state,
  billingKnown,
}: {
  user: AccountUser;
  state: SettingsState;
  /** False when the plan could not be read: deletion waits until it can. */
  billingKnown: boolean;
}) {
  return (
    <>
      <Profile user={user} />
      <Security user={user} />
      <Session email={user.email} />
      <DeleteAccount state={state} billingKnown={billingKnown} />
    </>
  );
}
