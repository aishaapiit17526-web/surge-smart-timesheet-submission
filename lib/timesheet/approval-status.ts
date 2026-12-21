import {
  APPROVAL_RULES,
  type ApprovalRules,
  type ReviewKind,
  type ReviewStatus,
  type ReviewerRole,
} from "./approval-rules";

/*
 * Statuses and warnings worked out from the review steps that are saved.
 * Pure, so the inbox, the review page, My timesheet and the tests agree.
 */

export interface StepState {
  id: string;
  kind: ReviewKind;
  scopeKey: string;
  projectId: string | null;
  reviewerId: string | null;
  reviewerRole: ReviewerRole;
  status: ReviewStatus;
  issue: string | null;
}

/** Steps that still count (not SUPERSEDED by a correction or a recall) */
export function activeSteps<T extends StepState>(steps: T[]): T[] {
  return steps.filter((step) => step.status !== "SUPERSEDED");
}

export function finalStep<T extends StepState>(steps: T[]): T | undefined {
  return activeSteps(steps).find((step) => step.kind === "FINAL");
}

/**
 * The steps that must be approved before the final review opens. The final
 * reviewer's own project or internal steps are not among them: one decision
 * covers those and the final review together (rule 8).
 */
export function finalPrerequisites<T extends StepState>(steps: T[]): T[] {
  const final = finalStep(steps);
  return activeSteps(steps).filter(
    (step) =>
      step.kind !== "FINAL" &&
      !(
        final?.reviewerId &&
        step.kind !== "EXCEPTION" &&
        step.reviewerId === final.reviewerId
      ),
  );
}

/** WAITING or PENDING: what the final step should be now */
export function finalStatusFor(steps: StepState[]): "WAITING" | "PENDING" {
  // Corrections first: the final review waits until they are approved again
  if (activeSteps(steps).some((step) => step.status === "CHANGES_REQUESTED")) {
    return "WAITING";
  }
  return finalPrerequisites(steps).every((step) => step.status === "APPROVED")
    ? "PENDING"
    : "WAITING";
}

/** Every step approved: the week can be locked */
export function isFullyApproved(steps: StepState[]): boolean {
  const active = activeSteps(steps);
  return (
    active.length > 0 && active.every((step) => step.status === "APPROVED")
  );
}

/** A step nobody can act on yet: no reviewer and an issue saying why */
export function hasRoutingIssue(step: StepState): boolean {
  return step.issue !== null && step.status !== "APPROVED";
}

/** How long after submitting a week can still be taken back */
export const RECALL_WINDOW_HOURS = 24;

/**
 * Can the employee take a submitted week back? Only within 24 hours of
 * submitting it, and only until a reviewer acts:
 * one approval or change request ends it, even when it was superseded later.
 * A week a reviewer sent back before can't be recalled either. The version
 * isn't part of the rule: a week that was recalled and submitted again can
 * be recalled again. Checking whose week it is stays with the caller.
 */
export function canRecall(week: {
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
  /** Every review step, SUPERSEDED ones too */
  steps: { status: ReviewStatus; decidedAt: Date | null }[];
  /** A reviewer sent entries back at some point, resolved or not */
  hasReturns: boolean;
  /** The status the week was last submitted from, or null when not known */
  submittedFrom: string | null;
  /** When it was submitted, and the time now. Without them the 24 hours
      aren't checked. */
  submittedAt?: Date | null;
  now?: Date;
}): boolean {
  const withinWindow =
    !week.submittedAt ||
    (week.now ?? new Date()).getTime() - week.submittedAt.getTime() <=
      RECALL_WINDOW_HOURS * 60 * 60 * 1000;
  return (
    week.status === "SUBMITTED" &&
    withinWindow &&
    !week.hasReturns &&
    week.submittedFrom !== "REJECTED" &&
    week.steps.every(
      (step) =>
        step.decidedAt === null &&
        step.status !== "APPROVED" &&
        step.status !== "CHANGES_REQUESTED",
    )
  );
}

/**
 * Submitted again after a reviewer asked for changes. A week the employee
 * recalled and submitted again also has a higher version, but isn't one.
 */
export function isResubmitted(week: {
  submissionVersion: number;
  hasReturns: boolean;
}): boolean {
  return week.submissionVersion > 1 && week.hasReturns;
}

export type WorkflowStatus =
  | "DRAFT"
  | "NOT_ROUTED"
  | "PENDING_REVIEW"
  | "PENDING_PROJECT_REVIEW"
  | "PARTIALLY_APPROVED"
  | "CHANGES_REQUESTED"
  | "RESUBMITTED"
  | "PENDING_FINAL_REVIEW"
  | "PENDING_EXCEPTION_REVIEW"
  | "ROUTING_ISSUE"
  | "APPROVED"
  | "SENT_BACK";

export function deriveWorkflowStatus(week: {
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
  submissionVersion: number;
  /** A reviewer sent entries back at some point, resolved or not */
  hasReturns: boolean;
  steps: StepState[];
}): WorkflowStatus {
  if (week.status === "DRAFT") return "DRAFT";
  if (week.status === "APPROVED") return "APPROVED";
  if (week.status === "REJECTED") return "SENT_BACK";

  const active = activeSteps(week.steps);
  // Submitted before multi-step approvals existed: no steps were made
  if (active.length === 0) return "NOT_ROUTED";
  if (active.some(hasRoutingIssue)) return "ROUTING_ISSUE";
  if (active.some((step) => step.status === "CHANGES_REQUESTED")) {
    return "CHANGES_REQUESTED";
  }
  if (finalStep(active)?.status === "PENDING") return "PENDING_FINAL_REVIEW";

  const firstLevel = active.filter(
    (step) => step.kind === "PROJECT" || step.kind === "INTERNAL",
  );
  const exception = active.find((step) => step.kind === "EXCEPTION");
  if (
    exception?.status === "PENDING" &&
    firstLevel.every((step) => step.status === "APPROVED")
  ) {
    return "PENDING_EXCEPTION_REVIEW";
  }
  if (isResubmitted(week)) return "RESUBMITTED";
  if (firstLevel.some((step) => step.status === "APPROVED")) {
    return "PARTIALLY_APPROVED";
  }
  return firstLevel.some((step) => step.kind === "PROJECT")
    ? "PENDING_PROJECT_REVIEW"
    : "PENDING_REVIEW";
}

export function workflowLabel(
  status: WorkflowStatus,
  steps: StepState[] = [],
): string {
  switch (status) {
    case "DRAFT":
      return "Draft";
    case "NOT_ROUTED":
      return "Submitted";
    case "PENDING_REVIEW":
      return "Pending review";
    case "PENDING_PROJECT_REVIEW":
      return "Pending project review";
    case "PARTIALLY_APPROVED":
      return "Partially approved";
    case "CHANGES_REQUESTED":
      return "Changes requested";
    case "RESUBMITTED":
      return "Resubmitted";
    case "PENDING_FINAL_REVIEW": {
      const role = finalStep(steps)?.reviewerRole;
      if (role === "DEPARTMENT_HEAD") return "Pending Department Head review";
      if (role === "SENIOR_REVIEWER") return "Pending senior review";
      return "Pending final review";
    }
    case "PENDING_EXCEPTION_REVIEW":
      return "Pending HR exception review";
    case "ROUTING_ISSUE":
      return "Routing issue";
    case "APPROVED":
      return "Approved and locked";
    case "SENT_BACK":
      return "Sent back";
  }
}

/** The chip colour for a status: green, red, dashed (waiting) or neutral */
export type StatusTone = "positive" | "negative" | "waiting" | "neutral";

export function workflowTone(status: WorkflowStatus): StatusTone {
  switch (status) {
    case "APPROVED":
      return "positive";
    case "CHANGES_REQUESTED":
    case "ROUTING_ISSUE":
    case "SENT_BACK":
      return "negative";
    case "DRAFT":
      return "waiting";
    default:
      return "neutral";
  }
}

export function stepTone(status: ReviewStatus): StatusTone {
  if (status === "APPROVED") return "positive";
  if (status === "CHANGES_REQUESTED") return "negative";
  if (status === "WAITING" || status === "SUPERSEDED") return "waiting";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Hours and warnings
// ---------------------------------------------------------------------------

/** Recorded hours per date: every entry's hours added up (all projects) */
export function dailyRecordedHours(
  entries: { date: string; hours: number }[],
): Record<string, number> {
  const days: Record<string, number> = {};
  for (const entry of entries) {
    days[entry.date] = (days[entry.date] ?? 0) + entry.hours;
  }
  return days;
}

/** Dates above the long-day threshold, oldest first */
export function longDays(
  dailyHours: Record<string, number>,
  rules: ApprovalRules = APPROVAL_RULES,
): string[] {
  return Object.entries(dailyHours)
    .filter(([, hours]) => hours > rules.longDayHours + 1e-9)
    .map(([date]) => date)
    .sort();
}

/** "YYYY-MM-DD" of a moment in Sri Lanka (UTC+5:30, no daylight saving) */
function colomboDate(moment: Date): string {
  return new Date(moment.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Working days (Mon-Fri) after `from`'s date, up to and including `to`'s */
export function workingDaysBetween(from: Date, to: Date): number {
  const start = colomboDate(from);
  const end = colomboDate(to);
  let count = 0;
  const day = new Date(`${start}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  while (day.toISOString().slice(0, 10) <= end) {
    const weekday = day.getUTCDay();
    if (weekday !== 0 && weekday !== 6) count++;
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return count;
}

/** A pending review older than the allowed working days */
export function isOverdue(
  activatedAt: Date | null,
  now: Date,
  rules: ApprovalRules = APPROVAL_RULES,
): boolean {
  if (!activatedAt) return false;
  return workingDaysBetween(activatedAt, now) > rules.overdueAfterWorkingDays;
}

export type WarningCode =
  | "LONG_DAY"
  | "OVERDUE"
  | "RESUBMITTED"
  | "ROUTING_ISSUE"
  | "EXCEPTION";

export const WARNING_LABELS: Record<WarningCode, string> = {
  LONG_DAY: "Long day",
  OVERDUE: "Overdue review",
  RESUBMITTED: "Resubmitted",
  ROUTING_ISSUE: "Missing reviewer",
  EXCEPTION: "Policy exception",
};

/**
 * Warnings that keep a submission out of bulk approval: each needs a look
 * at the details. An overdue review is about the reviewer, not the hours,
 * so it doesn't.
 */
// A long day is only a note: it doesn't stop a week being approved with others
export const BULK_BLOCKING_WARNINGS: readonly WarningCode[] = [
  "RESUBMITTED",
  "ROUTING_ISSUE",
  "EXCEPTION",
];

export function blocksBulkApproval(warnings: WarningCode[]): boolean {
  return warnings.some((code) => BULK_BLOCKING_WARNINGS.includes(code));
}

// ---------------------------------------------------------------------------
// Fingerprints: has a scope's time changed since it was approved?
// ---------------------------------------------------------------------------

export interface FingerprintEntry {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  title: string;
  description: string;
  projectId: string | null;
}

/** A stable text of a scope's entries (hashed on the server) */
export function canonicalEntries(entries: FingerprintEntry[]): string {
  return [...entries]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((entry) =>
      [
        entry.id,
        entry.date,
        entry.startTime ?? "",
        entry.endTime ?? "",
        entry.hours.toFixed(2),
        entry.title,
        entry.description,
        entry.projectId ?? "",
      ].join("\u001f"),
    )
    .join("\u001e");
}

/** The entries a step covers: one project, the internal hours, or all */
export function entriesInScope<T extends { projectId: string | null }>(
  entries: T[],
  step: { kind: ReviewKind; projectId: string | null },
): T[] {
  if (step.kind === "PROJECT") {
    return entries.filter((entry) => entry.projectId === step.projectId);
  }
  if (step.kind === "INTERNAL") {
    return entries.filter((entry) => entry.projectId === null);
  }
  return entries;
}
