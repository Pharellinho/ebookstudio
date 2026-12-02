import type { CreditTier } from "@/lib/billing/plans";

/**
 * Where the account stands, worked out once by the Settings page from our
 * own database and handed to every panel. Plain data, safe for any component.
 */
export type SettingsState = {
  paid: boolean;
  cancelling: boolean;
  pastDue: boolean;
  trialing: boolean;
  /** Free again after a Pro plan that ended. */
  exPro: boolean;
  /** A first Pro payment that never went through. */
  incomplete: boolean;
  /** Back from checkout, Pro not applied yet. */
  activating: boolean;
  /** Back from checkout with Pro on: the success banner shows. */
  justPaid: boolean;
  /** Less than two hours before the renewal: no upgrade. */
  renewingSoon: boolean;
  stripeOn: boolean;
  hasCustomer: boolean;
  topTier: boolean;
  tier: CreditTier | null;
  balance: number;
  freeBookUsed: boolean;
  status: string | null;
  /** "14 Jan 2027" and "14 Jan", from the end of the current period. */
  periodEnd: string | null;
  periodEndShort: string | null;
  /** ?tier= on arrival, for the ladder. */
  preselect: number | null;
};

export function creditsState(state: SettingsState): "active" | "cancelling" | "past_due" {
  if (state.pastDue) return "past_due";
  if (state.cancelling) return "cancelling";
  return "active";
}
