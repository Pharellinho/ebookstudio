"use client";

import { useClerk } from "@clerk/nextjs";

/**
 * Opens the sign-in provider's own window (Clerk) on the profile or the
 * security page. Name, photo, password, two-step and account deletion are
 * all managed there; this page only shows where things stand.
 */
export function AccountButton({
  action,
  label,
  className,
}: {
  action: "profile" | "security";
  label: string;
  className: string;
}) {
  const clerk = useClerk();
  return (
    <button
      type="button"
      onClick={() =>
        clerk.openUserProfile(action === "security" ? { __experimental_startPath: "/security" } : undefined)
      }
      className={className}
    >
      {label}
    </button>
  );
}
