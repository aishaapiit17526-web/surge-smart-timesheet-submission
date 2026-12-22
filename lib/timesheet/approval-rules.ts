/*
 * Timesheet approval business rules: the one place to change them.
 * Plain data and pure functions, so the browser, the server and the tests
 * all use the same rules. See docs/timesheet-approval.md.
 */

/** Same values as TimesheetReviewKind in prisma/schema.prisma */
export type ReviewKind = "PROJECT" | "INTERNAL" | "FINAL" | "EXCEPTION";
/** Same values as TimesheetReviewStatus in prisma/schema.prisma */
export type ReviewStatus =
  | "WAITING"
  | "PENDING"
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "SUPERSEDED";
/** Same values as TimesheetReviewerRole in prisma/schema.prisma */
export type ReviewerRole =
  | "PROJECT_MANAGER"
  | "DEPARTMENT_HEAD"
  | "SENIOR_REVIEWER"
  | "HR";

/**
 * EXCEPTIONS_ONLY: HR reviews a week only when a policy exception rule asks
 * for it (the proposed refinement). EVERY_TIMESHEET: HR reviews every week,
 * as the original backlog required.
 */
export type HrReviewMode = "EXCEPTIONS_ONLY" | "EVERY_TIMESHEET";

export interface ApprovalRules {
  /** Days with more recorded hours than this are highlighted. A warning only. */
  longDayHours: number;
  /**
   * A pending review is overdue after this many working days (Mon-Fri).
   * PROPOSED default: the backlog has no approved review deadline yet.
   */
  overdueAfterWorkingDays: number;
  hrReview: HrReviewMode;
  /**
   * A day above this many hours needs an HR policy-exception review.
   * null = off: no exception policy has been approved yet.
   */
  hrExceptionDailyHours: number | null;
  /** The shortest reason a reviewer may give when requesting changes */
  minChangeReasonLength: number;
  /** Rows per page in the approvals inbox */
  inboxPageSize: number;
}

export const APPROVAL_RULES: ApprovalRules = {
  longDayHours: 10,
  overdueAfterWorkingDays: 2,
  hrReview: "EXCEPTIONS_ONLY",
  hrExceptionDailyHours: null,
  minChangeReasonLength: 10,
  inboxPageSize: 20,
};

export const REVIEWER_ROLE_LABELS: Record<ReviewerRole, string> = {
  PROJECT_MANAGER: "Project Manager",
  DEPARTMENT_HEAD: "Department Head",
  SENIOR_REVIEWER: "Senior reviewer",
  HR: "HR",
};

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  WAITING: "Waiting",
  PENDING: "Pending",
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
  SUPERSEDED: "No longer needed",
};

export const ENTRY_SOURCE_LABELS: Record<string, string> = {
  MANUAL: "Manual entry",
  JIRA: "Jira",
  GITHUB: "GitHub activity",
  OUTLOOK: "Outlook meeting",
  CALENDAR: "Calendar",
};
