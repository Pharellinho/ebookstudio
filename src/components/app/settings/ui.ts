/* Shared classes for the Settings page. One honey button per tab at most
   (btnPrimary); confirm and checkout buttons are dark so they never compete. */

export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const BUTTON =
  "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50";

export const btnPrimary = `${BUTTON} bg-primary font-extrabold text-on-primary hover:bg-primary-strong ${FOCUS}`;

export const btnSecondary = `${BUTTON} border border-border bg-background font-semibold text-foreground hover:bg-muted ${FOCUS}`;

/* Small to the eye, but the ::before keeps a 44px hit area. */
export const btnSmall = `relative inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-full border border-border bg-background px-4 text-[13px] font-semibold text-foreground transition-colors before:absolute before:-inset-1 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;

export const btnDark = `${BUTTON} bg-foreground font-extrabold text-background hover:bg-foreground/85 ${FOCUS}`;

export const btnDanger = `${BUTTON} border border-destructive/40 bg-background font-semibold text-destructive hover:bg-destructive/5 ${FOCUS}`;

export const textLink = `cursor-pointer text-sm font-semibold text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground ${FOCUS}`;

export const actionGroup = "flex w-full flex-col gap-2 sm:w-auto sm:flex-row";

/* Children of an actionGroup: full width on phones. */
export const actionItem = "w-full sm:w-auto";
