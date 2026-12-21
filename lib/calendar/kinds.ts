/*
 * Commitment kind: WHAT the activity is (a meeting, a deadline, focus time…).
 * Separate from the category, which says WHOSE calendar it belongs to and who
 * may manage it. Kinds never change permissions. Pure; safe in the browser.
 *
 * LEAVE is a classification only: there is no leave request or approval flow.
 */

export const COMMITMENT_KINDS = [
  "MEETING",
  "DEADLINE",
  "REMINDER",
  "LEAVE",
  "FOCUS",
  "LEARNING",
] as const;

export type CommitmentKind = (typeof COMMITMENT_KINDS)[number];

/** Existing commitments and requests that do not send a kind. */
export const DEFAULT_KIND: CommitmentKind = "MEETING";

export const KIND_LABEL: Record<CommitmentKind, string> = {
  MEETING: "Meeting",
  DEADLINE: "Deadline",
  REMINDER: "Reminder",
  LEAVE: "Leave",
  FOCUS: "Focus time",
  LEARNING: "Learning",
};

export function isCommitmentKind(value: unknown): value is CommitmentKind {
  return (
    typeof value === "string" &&
    (COMMITMENT_KINDS as readonly string[]).includes(value)
  );
}

/** Kinds of commitment that are time spent, so they can go on a timesheet */
export function isTimeSpent(kind: CommitmentKind): boolean {
  return kind === "MEETING" || kind === "FOCUS" || kind === "LEARNING";
}

/*
 * What a personal commitment that is work was spent on ("Activity category"
 * on the form). It decides the timesheet row. Same values as WorkCategory in
 * prisma/schema.prisma.
 */
export const WORK_CATEGORIES = [
  "FOCUS",
  "MEETING",
  "LEARNING",
  "RESEARCH",
  "DOCUMENTATION",
  "TESTING",
  "OTHER",
] as const;

export type WorkCategory = (typeof WORK_CATEGORIES)[number];

export const WORK_CATEGORY_LABEL: Record<WorkCategory, string> = {
  FOCUS: "Focus time",
  MEETING: "Meeting",
  LEARNING: "Learning & development",
  RESEARCH: "Research",
  DOCUMENTATION: "Documentation",
  TESTING: "Testing",
  OTHER: "Other work",
};

export function isWorkCategory(value: unknown): value is WorkCategory {
  return (
    typeof value === "string" &&
    (WORK_CATEGORIES as readonly string[]).includes(value)
  );
}

/** The kind a commitment of this category gets */
export function kindOfWork(category: WorkCategory): CommitmentKind {
  return category === "MEETING" || category === "LEARNING" ? category : "FOCUS";
}

/** The category of a commitment that only has a kind */
export function workOfKind(kind: CommitmentKind): WorkCategory {
  return kind === "LEARNING" || kind === "FOCUS" ? kind : "MEETING";
}
