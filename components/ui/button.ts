/*
 * Button styles from docs/design/f2-employees, for <button> and <Link>
 * alike. All are 44px tall, so they're easy to tap.
 */

const BASE =
  "focus-ring inline-flex h-11 flex-none items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap no-underline disabled:cursor-progress disabled:opacity-70";

export const BUTTON_STYLES = {
  /** Red call to action, e.g. "Add employee". Uses the darker red so white
   *  text has enough contrast. */
  primary: `${BASE} bg-brand-strong px-5 text-[15px] text-white shadow-button-red`,
  /** Glass, e.g. "Cancel" */
  secondary: `glass ${BASE} px-[18px] text-sm text-ink`,
  /** Black in light mode, white in dark mode: a decision that isn't the
   *  page's main red action, e.g. "Approve" */
  ink: `${BASE} bg-ink px-[18px] text-sm text-surface`,
  /** Red outline, e.g. "Deactivate employee" */
  danger: `${BASE} border-[1.5px] border-danger px-[18px] text-sm text-danger`,
} as const;
