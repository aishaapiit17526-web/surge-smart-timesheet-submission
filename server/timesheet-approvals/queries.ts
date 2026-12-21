// Server only: what each person may see of the approval workflow.
// PRIVACY: a reviewer who only reviews some projects of a week gets full
// details for those projects and daily hour totals for the rest. Other
// project names, clients and descriptions never leave the server for them.
import type { Prisma, SystemRole } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  APPROVAL_RULES,
  ENTRY_SOURCE_LABELS,
  REVIEWER_ROLE_LABELS,
  REVIEW_STATUS_LABELS,
  type ReviewKind,
  type ReviewStatus,
  type ReviewerRole,
} from "@/lib/timesheet/approval-rules";
import {
  activeSteps,
  blocksBulkApproval,
  canRecall,
  dailyRecordedHours,
  deriveWorkflowStatus,
  finalPrerequisites,
  hasRoutingIssue,
  isOverdue,
  isResubmitted,
  longDays,
  stepTone,
  workingDaysBetween,
  workflowLabel,
  workflowTone,
  WARNING_LABELS,
  type StatusTone,
  type WarningCode,
  type WorkflowStatus,
} from "@/lib/timesheet/approval-status";
import { loadNonWorkingDays } from "@/lib/timesheet/load-non-working-days";
import {
  addDays,
  dateParts,
  reportedHours,
  shortDate,
  weekDates,
  weekRangeLabel,
} from "@/lib/timesheet/week";
import {
  nonWorkingDateSet,
  weeklyTargetHours,
} from "@/lib/timesheet/working-days";
import { entryHours, lastSubmittedFrom } from "./workflow";

export interface Viewer {
  id: string;
  systemRole: SystemRole;
}

const dateString = (date: Date) => date.toISOString().slice(0, 10);
const iso = (date: Date | null) => (date ? date.toISOString() : null);
const round = (hours: number) => Math.round(hours * 100) / 100;

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

export interface StepView {
  id: string;
  kind: ReviewKind;
  scope: string;
  reviewerName: string | null;
  reviewerRole: string;
  status: ReviewStatus;
  statusLabel: string;
  tone: StatusTone;
  decidedBy: string | null;
  decidedAt: string | null;
  comment: string | null;
  note: string | null;
  issue: string | null;
  overdue: boolean;
}

export interface HistoryEvent {
  id: string;
  at: string;
  actor: string;
  role: string;
  action: string;
  scope: string | null;
  fromStatus: string | null;
  toStatus: string | null;
  comment: string | null;
}

export interface Warning {
  code: WarningCode;
  label: string;
  detail: string;
}

type ReviewRow = Prisma.TimesheetReviewGetPayload<{
  include: {
    reviewer: { select: { fullName: true } };
    decidedBy: { select: { fullName: true } };
    project: { select: { id: true; name: true } };
  };
}>;

const REVIEW_INCLUDE = {
  reviewer: { select: { fullName: true } },
  decidedBy: { select: { fullName: true } },
  project: { select: { id: true, name: true } },
} as const;

function scopeLabel(step: { kind: ReviewKind; project: { name: string } | null }) {
  switch (step.kind) {
    case "PROJECT":
      return step.project?.name ?? "Project";
    case "INTERNAL":
      return "Internal work";
    case "FINAL":
      return "Whole week (final review)";
    case "EXCEPTION":
      return "HR policy exception";
  }
}

function stepView(step: ReviewRow, now: Date): StepView {
  return {
    id: step.id,
    kind: step.kind,
    scope: scopeLabel(step),
    reviewerName:
      step.reviewer?.fullName ?? (step.reviewerRole === "HR" && !step.issue ? "Any HR reviewer" : null),
    reviewerRole: REVIEWER_ROLE_LABELS[step.reviewerRole as ReviewerRole],
    status: step.status,
    statusLabel: REVIEW_STATUS_LABELS[step.status],
    tone: stepTone(step.status),
    decidedBy: step.decidedBy?.fullName ?? null,
    decidedAt: iso(step.decidedAt),
    comment: step.comment,
    note: step.note,
    issue: step.status === "APPROVED" ? null : step.issue,
    overdue: step.status === "PENDING" && !step.issue && isOverdue(step.activatedAt, now),
  };
}

/** What a viewer may see and do on one timesheet */
function perspective(viewer: Viewer, reviews: ReviewRow[]) {
  const steps = activeSteps(reviews);
  const isHr = viewer.systemRole === "HR";
  const mine = steps.filter(
    (step) =>
      step.reviewerId === viewer.id ||
      (isHr && step.reviewerRole === "HR" && step.reviewerId === null),
  );
  const full = isHr || mine.some((step) => step.kind === "FINAL" || step.kind === "EXCEPTION");
  const projects = new Set(
    mine.filter((step) => step.kind === "PROJECT").map((step) => step.projectId),
  );
  const internal = mine.some((step) => step.kind === "INTERNAL");
  const sees = (projectId: string | null) =>
    full || (projectId === null ? internal : projects.has(projectId));
  const actionable = mine.filter((step) => step.status === "PENDING" && !step.issue);
  return { steps, mine, full, sees, actionable, isHr };
}

const ACTION_LABELS: Record<string, string> = {
  TIMESHEET_SUBMITTED: "Submitted the week",
  TIMESHEET_RECALLED: "Recalled the week",
  TIMESHEET_RESUBMITTED: "Resubmitted corrections",
  TIMESHEET_REVIEW_APPROVED: "Approved",
  TIMESHEET_CHANGES_REQUESTED: "Requested changes",
  TIMESHEET_ENTRY_CORRECTED: "Corrected an entry",
  TIMESHEET_ENTRY_REMOVED: "Removed an entry",
  TIMESHEET_FINALIZED: "Approved and locked the week",
  TIMESHEET_REROUTED: "Checked the routing again",
};

const STATUS_WORDS: Record<string, string> = {
  DRAFT: "Draft",
  REJECTED: "Sent back",
  SUBMITTED: "Submitted",
  RESUBMITTED: "Resubmitted",
  PENDING: "Pending",
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
};

async function loadHistory(
  timesheetId: string,
  sees: (projectId: string | null) => boolean,
  full: boolean,
): Promise<HistoryEvent[]> {
  const events = await prisma.auditLog.findMany({
    where: { entityType: "Timesheet", entityId: timesheetId, action: { startsWith: "TIMESHEET_" } },
    orderBy: { createdAt: "asc" },
    include: { actor: { select: { fullName: true } } },
  });
  const visible: HistoryEvent[] = [];
  for (const event of events) {
    const details = (event.details ?? {}) as Record<string, unknown>;
    const scopeKey = typeof details.scopeKey === "string" ? details.scopeKey : null;
    const projectIds = Array.isArray(details.projectIds)
      ? (details.projectIds as (string | null)[])
      : null;
    if (!full) {
      if (scopeKey) {
        const allowed = scopeKey.startsWith("project:")
          ? sees(scopeKey.slice("project:".length))
          : scopeKey === "internal" && sees(null);
        if (!allowed) continue;
      } else if (projectIds && !projectIds.some((id) => sees(id))) {
        continue;
      }
    }
    const text = (key: string) => (typeof details[key] === "string" ? (details[key] as string) : null);
    const from = text("fromStatus");
    const to = text("toStatus");
    visible.push({
      id: event.id,
      at: event.createdAt.toISOString(),
      actor: event.actor.fullName,
      role: text("actorRole") ?? "Employee",
      action: ACTION_LABELS[event.action] ?? event.action,
      scope: text("scope"),
      fromStatus: from ? (STATUS_WORDS[from] ?? from) : null,
      toStatus: to ? (STATUS_WORDS[to] ?? to) : null,
      comment: text("comment") ?? text("previousComment"),
    });
  }
  return visible;
}

// ---------------------------------------------------------------------------
// Sidebar: is this person a reviewer, and how many weeks wait for them?
// ---------------------------------------------------------------------------

async function pendingTimesheetIds(viewer: Viewer): Promise<string[]> {
  const or: Prisma.TimesheetReviewWhereInput[] = [{ reviewerId: viewer.id }];
  if (viewer.systemRole === "HR") or.push({ reviewerRole: "HR", reviewerId: null });
  const rows = await prisma.timesheetReview.findMany({
    where: {
      status: "PENDING",
      issue: null,
      OR: or,
      timesheet: { status: "SUBMITTED", employeeId: { not: viewer.id } },
    },
    select: { timesheetId: true },
    distinct: ["timesheetId"],
  });
  return rows.map((row) => row.timesheetId);
}

/** Never throws: an approvals problem must not break the app shell. */
export async function approvalNavInfo(
  viewer: Viewer,
): Promise<{ isReviewer: boolean; pending: number }> {
  try {
    const profile = await prisma.employeeProfile.findUnique({
      where: { id: viewer.id },
      select: {
        headOf: { select: { id: true } },
        _count: {
          select: {
            managedProjects: { where: { isActive: true } },
            seniorReviewerFor: true,
            timesheetReviews: true,
          },
        },
      },
    });
    const isReviewer =
      viewer.systemRole === "HR" ||
      Boolean(profile?.headOf) ||
      (profile?._count.managedProjects ?? 0) > 0 ||
      (profile?._count.seniorReviewerFor ?? 0) > 0 ||
      (profile?._count.timesheetReviews ?? 0) > 0;
    const pending = isReviewer ? (await pendingTimesheetIds(viewer)).length : 0;
    return { isReviewer, pending };
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    console.error("[approvals] nav info failed", typeof code === "string" ? code : "");
    return { isReviewer: false, pending: 0 };
  }
}

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

export type InboxTab = "mine" | "others" | "done";
export type InboxSort = "oldest" | "newest" | "employee" | "week";

export interface InboxFilters {
  tab: InboxTab;
  q: string;
  project: string;
  week: string;
  status: string;
  sort: InboxSort;
  page: number;
}

export interface InboxRow {
  timesheetId: string;
  employeeName: string;
  employeeNo: string;
  department: string;
  scope: string;
  weekStart: string;
  weekLabel: string;
  hours: number;
  submittedAt: string | null;
  status: WorkflowStatus;
  statusLabel: string;
  tone: StatusTone;
  /** What the viewer's own part is, e.g. "Your review: pending" */
  myPart: string;
  warnings: Warning[];
  bulk: {
    eligible: boolean;
    reason: string | null;
    submissionVersion: number;
    steps: { id: string; version: number }[];
  };
}

export interface InboxResult {
  rows: InboxRow[];
  total: number;
  page: number;
  pageCount: number;
  counts: Record<InboxTab, number>;
  projects: { id: string; name: string }[];
  weeks: { value: string; label: string }[];
  statuses: { value: string; label: string }[];
}

export async function listInbox(
  viewer: Viewer,
  filters: InboxFilters,
  now: Date = new Date(),
): Promise<InboxResult> {
  const isHr = viewer.systemRole === "HR";
  const or: Prisma.TimesheetReviewWhereInput[] = [{ reviewerId: viewer.id }];
  if (isHr) or.push({ reviewerRole: "HR" }, { issue: { not: null } });

  const timesheets = await prisma.timesheet.findMany({
    where: {
      employeeId: { not: viewer.id },
      status: { in: ["SUBMITTED", "APPROVED"] },
      reviews: { some: { status: { not: "SUPERSEDED" }, OR: or } },
    },
    orderBy: { weekStart: "desc" },
    take: 500,
    include: {
      employee: {
        select: { fullName: true, employeeNo: true, department: { select: { name: true } } },
      },
      reviews: { include: REVIEW_INCLUDE },
      entries: {
        select: { id: true, date: true, projectId: true, hours: true, startTime: true, endTime: true },
      },
      _count: { select: { entryReturns: true } },
    },
  });

  const all: (InboxRow & { tab: InboxTab; projectIds: (string | null)[] })[] = [];
  const projectNames = new Map<string, string>();

  for (const timesheet of timesheets) {
    const view = perspective(viewer, timesheet.reviews);
    if (view.mine.length === 0 && !isHr) continue;
    const tab: InboxTab =
      timesheet.status === "APPROVED" ? "done" : view.actionable.length > 0 ? "mine" : "others";

    const entries = timesheet.entries.map((entry) => ({
      date: dateString(entry.date),
      projectId: entry.projectId,
      hours: entryHours(entry),
    }));
    const visibleEntries = entries.filter((entry) => view.sees(entry.projectId));
    const visibleProjects = view.steps.filter(
      (step) => step.kind === "PROJECT" && step.project && view.sees(step.projectId),
    );
    for (const step of visibleProjects) projectNames.set(step.project!.id, step.project!.name);

    const hasInternal = entries.some((entry) => entry.projectId === null);
    const scope = view.full
      ? `Whole week · ${visibleProjects.length === 1 ? "1 project" : `${visibleProjects.length} projects`}${hasInternal ? " + internal" : ""}`
      : [
          ...visibleProjects.map((step) => step.project!.name),
          ...(view.mine.some((step) => step.kind === "INTERNAL") ? ["Internal work"] : []),
        ].join(", ");

    const hasReturns = timesheet._count.entryReturns > 0;
    const status = deriveWorkflowStatus({
      status: timesheet.status,
      submissionVersion: timesheet.submissionVersion,
      hasReturns,
      steps: view.steps,
    });

    const warnings: Warning[] = [];
    const long = longDays(dailyRecordedHours(entries));
    if (long.length > 0) {
      warnings.push({
        code: "LONG_DAY",
        label: WARNING_LABELS.LONG_DAY,
        detail: `Over ${APPROVAL_RULES.longDayHours} h on ${long.map(shortDate).join(", ")}`,
      });
    }
    if (timesheet.status === "SUBMITTED") {
      const watched = tab === "mine" ? view.actionable : view.steps.filter((s) => s.status === "PENDING" && !s.issue);
      const late = watched.filter((step) => isOverdue(step.activatedAt, now));
      if (late.length > 0) {
        const days = Math.max(...late.map((step) => workingDaysBetween(step.activatedAt!, now)));
        warnings.push({
          code: "OVERDUE",
          label: WARNING_LABELS.OVERDUE,
          detail: `Waiting ${days} working days (more than ${APPROVAL_RULES.overdueAfterWorkingDays})`,
        });
      }
      if (isResubmitted({ submissionVersion: timesheet.submissionVersion, hasReturns })) {
        warnings.push({
          code: "RESUBMITTED",
          label: WARNING_LABELS.RESUBMITTED,
          detail: `Version ${timesheet.submissionVersion}: check the corrected entries`,
        });
      }
      const issue = view.steps.find(hasRoutingIssue);
      if (issue) {
        warnings.push({
          code: "ROUTING_ISSUE",
          label: WARNING_LABELS.ROUTING_ISSUE,
          detail: view.full ? (issue.issue ?? "") : "A reviewer is missing for another part of this week",
        });
      }
      const exception = view.steps.find((s) => s.kind === "EXCEPTION" && s.status !== "APPROVED");
      if (exception) {
        warnings.push({
          code: "EXCEPTION",
          label: WARNING_LABELS.EXCEPTION,
          detail: exception.note ?? "Needs an HR policy-exception review",
        });
      }
    }

    const codes = warnings.map((w) => w.code);
    const bulkBlocked = blocksBulkApproval(codes);
    const myStatuses = view.mine.map((step) => step.status);
    const myPart =
      view.mine.length === 0
        ? "Oversight"
        : view.actionable.length > 0
          ? `Waiting on you (${view.actionable.length === 1 ? "1 review" : `${view.actionable.length} reviews`})`
          : myStatuses.every((s) => s === "APPROVED")
            ? "You approved"
            : myStatuses.includes("CHANGES_REQUESTED")
              ? "You requested changes"
              : myStatuses.includes("WAITING")
                ? "Your final review opens after the others"
                : "Not yours to act on yet";

    all.push({
      tab,
      projectIds: visibleEntries.map((entry) => entry.projectId),
      timesheetId: timesheet.id,
      employeeName: timesheet.employee.fullName,
      employeeNo: timesheet.employee.employeeNo,
      department: timesheet.employee.department.name,
      scope,
      weekStart: dateString(timesheet.weekStart),
      weekLabel: weekRangeLabel(dateString(timesheet.weekStart)),
      hours: round(visibleEntries.reduce((sum, entry) => sum + entry.hours, 0)),
      submittedAt: iso(timesheet.submittedAt),
      status,
      statusLabel: workflowLabel(status, view.steps),
      tone: workflowTone(status),
      myPart,
      warnings,
      bulk: {
        eligible: tab === "mine" && !bulkBlocked,
        reason:
          tab !== "mine"
            ? "Not waiting on you"
            : bulkBlocked
              ? "Has warnings: open it to review"
              : null,
        submissionVersion: timesheet.submissionVersion,
        steps: view.actionable.map((step) => ({ id: step.id, version: step.version })),
      },
    });
  }

  const counts: Record<InboxTab, number> = { mine: 0, others: 0, done: 0 };
  for (const row of all) counts[row.tab]++;

  const q = filters.q.trim().toLowerCase();
  let rows = all.filter(
    (row) =>
      row.tab === filters.tab &&
      (!q || row.employeeName.toLowerCase().includes(q) || row.employeeNo.toLowerCase().includes(q)) &&
      (!filters.project || row.projectIds.includes(filters.project)) &&
      (!filters.week || row.weekStart === filters.week) &&
      (!filters.status || row.status === filters.status),
  );
  const bySubmitted = (a: InboxRow, b: InboxRow) => (a.submittedAt ?? "").localeCompare(b.submittedAt ?? "");
  rows = rows.sort((a, b) => {
    switch (filters.sort) {
      case "newest":
        return bySubmitted(b, a);
      case "employee":
        return a.employeeName.localeCompare(b.employeeName) || bySubmitted(a, b);
      case "week":
        return b.weekStart.localeCompare(a.weekStart) || a.employeeName.localeCompare(b.employeeName);
      default:
        return bySubmitted(a, b);
    }
  });

  const size = APPROVAL_RULES.inboxPageSize;
  const pageCount = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(Math.max(1, filters.page), pageCount);
  const weeks = [...new Set(all.map((row) => row.weekStart))].sort().reverse();
  const statuses = [...new Set(all.filter((r) => r.tab === filters.tab).map((row) => row.status))];

  return {
    // Only what the table shows goes to the browser
    rows: rows.slice((page - 1) * size, page * size).map((row) => {
      const shown: InboxRow & { tab?: InboxTab; projectIds?: unknown } = { ...row };
      delete shown.tab;
      delete shown.projectIds;
      return shown;
    }),
    total: rows.length,
    page,
    pageCount,
    counts,
    projects: [...projectNames].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    weeks: weeks.map((value) => ({ value, label: weekRangeLabel(value) })),
    statuses: statuses.map((value) => ({ value, label: workflowLabel(value) })),
  };
}

// ---------------------------------------------------------------------------
// One submission, as a reviewer sees it
// ---------------------------------------------------------------------------

export interface EntryView {
  id: string;
  date: string;
  start: string | null;
  end: string | null;
  hours: number;
  title: string;
  description: string;
  source: string;
  projectId: string | null;
  projectName: string;
  edited: boolean;
  /** The entry's notes, when some of its time was added from the calendar */
  calendarNotes: { text: string; hours: number; fromCalendar: boolean }[] | null;
  /** Hours added from the person's calendar */
  calendarHours: number;
  returned: { reason: string; by: string; at: string } | null;
  previous: { date: string; start: string | null; end: string | null; title: string; description: string; projectName: string } | null;
}

export interface DayView {
  date: string;
  label: string;
  /** Hours the viewer reviews in full */
  reviewed: number;
  /** All other recorded hours that day, as one total */
  other: number;
  total: number;
  long: boolean;
}

export interface ProjectBreakdown {
  key: string;
  name: string;
  clientName: string | null;
  reviewer: string;
  status: string;
  tone: StatusTone;
  hours: number;
  approvedHours: number;
}

export interface MyStep {
  id: string;
  version: number;
  kind: ReviewKind;
  scope: string;
  status: ReviewStatus;
  entryIds: string[];
}

export interface ReviewDetail {
  timesheetId: string;
  weekStart: string;
  weekLabel: string;
  submissionVersion: number;
  /** Submitted again after a reviewer asked for changes */
  resubmitted: boolean;
  submittedAt: string | null;
  employee: { name: string; employeeNo: string; jobTitle: string; department: string };
  status: WorkflowStatus;
  statusLabel: string;
  tone: StatusTone;
  view: "full" | "partial";
  isFinalReviewer: boolean;
  actionable: MyStep[];
  /** Approving all of `actionable` approves and locks the whole week */
  completesOnApprove: boolean;
  /** Why the viewer can't act now, or null */
  blockedReason: string | null;
  days: DayView[];
  entries: EntryView[];
  projects: ProjectBreakdown[] | null;
  totals: { reviewed: number; all: number; reported: number; weeklyTarget: number };
  steps: StepView[];
  warnings: Warning[];
  history: HistoryEvent[];
}

/** null = not found, or not this viewer's to see */
export async function getReviewDetail(
  viewer: Viewer,
  timesheetId: string,
  now: Date = new Date(),
): Promise<ReviewDetail | null> {
  const timesheet = await prisma.timesheet.findUnique({
    where: { id: timesheetId },
    include: {
      employee: {
        select: { fullName: true, employeeNo: true, jobTitle: true, department: { select: { name: true } } },
      },
      reviews: { include: REVIEW_INCLUDE, orderBy: { createdAt: "asc" } },
      entries: {
        include: {
          project: { select: { name: true } },
          notes: { select: { text: true, hours: true, commitmentId: true }, orderBy: { position: "asc" } },
        },
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
      },
      entryReturns: {
        include: { requestedBy: { select: { fullName: true } } },
        orderBy: { requestedAt: "desc" },
      },
    },
  });
  if (!timesheet || timesheet.employeeId === viewer.id) return null;
  if (timesheet.status !== "SUBMITTED" && timesheet.status !== "APPROVED") return null;
  const view = perspective(viewer, timesheet.reviews);
  const hasIssue = view.steps.some(hasRoutingIssue);
  if (view.mine.length === 0 && !(view.isHr && (hasIssue || timesheet.status === "APPROVED"))) {
    return null;
  }

  const all = timesheet.entries.map((entry) => ({ ...entry, h: entryHours(entry) }));
  const visible = all.filter((entry) => view.sees(entry.projectId));
  const days: DayView[] = weekDates(dateString(timesheet.weekStart)).map((date) => {
    const reviewed = visible.filter((e) => dateString(e.date) === date).reduce((s, e) => s + e.h, 0);
    const total = all.filter((e) => dateString(e.date) === date).reduce((s, e) => s + e.h, 0);
    const parts = dateParts(date);
    return {
      date,
      label: `${parts.weekday} ${parts.day} ${parts.month}`,
      reviewed: round(reviewed),
      other: round(total - reviewed),
      total: round(total),
      long: total > APPROVAL_RULES.longDayHours + 1e-9,
    };
  });

  const entries: EntryView[] = visible.map((entry) => {
    const returns = timesheet.entryReturns.filter((r) => r.entryId === entry.id);
    const open = returns.find((r) => !r.resolvedAt);
    const corrected = returns.find((r) => r.correctedAt);
    const prev = corrected?.previous as Record<string, unknown> | undefined;
    const fromCalendar = entry.notes.filter((note) => note.commitmentId);
    return {
      id: entry.id,
      date: dateString(entry.date),
      start: entry.startTime,
      end: entry.endTime,
      hours: round(entry.h),
      title: entry.title,
      description: entry.description,
      source: ENTRY_SOURCE_LABELS[entry.source] ?? entry.source,
      projectId: entry.projectId,
      projectName: entry.project?.name ?? "Internal work",
      edited: entry.editedByUser,
      calendarNotes:
        fromCalendar.length > 0
          ? entry.notes.map((note) => ({
              text: note.text,
              hours: round(Number(note.hours)),
              fromCalendar: !!note.commitmentId,
            }))
          : null,
      // Filled in by auto-fill, or added as notes before there was auto-fill
      calendarHours: round(
        entry.source === "CALENDAR"
          ? Math.min(entry.h, Number(entry.calendarHours ?? 0))
          : fromCalendar.reduce((sum, note) => sum + Number(note.hours), 0),
      ),
      returned: open
        ? { reason: open.reason, by: open.requestedBy.fullName, at: open.requestedAt.toISOString() }
        : null,
      previous: prev
        ? {
            date: String(prev.date ?? ""),
            start: (prev.startTime as string | null) ?? null,
            end: (prev.endTime as string | null) ?? null,
            title: String(prev.title ?? ""),
            description: String(prev.description ?? ""),
            projectName: (prev.projectName as string | null) ?? "Internal work",
          }
        : null,
    };
  });

  let projects: ProjectBreakdown[] | null = null;
  if (view.full) {
    projects = view.steps
      .filter((step) => step.kind === "PROJECT" || step.kind === "INTERNAL")
      .map((step) => {
        const hours = all
          .filter((e) => (step.kind === "PROJECT" ? e.projectId === step.projectId : e.projectId === null))
          .reduce((s, e) => s + e.h, 0);
        return {
          key: step.scopeKey,
          name: scopeLabel(step),
          clientName: null,
          reviewer: step.reviewer?.fullName
            ? `${step.reviewer.fullName} · ${REVIEWER_ROLE_LABELS[step.reviewerRole as ReviewerRole]}`
            : (step.issue ?? "No reviewer"),
          status: REVIEW_STATUS_LABELS[step.status],
          tone: stepTone(step.status),
          hours: round(hours),
          approvedHours: step.status === "APPROVED" ? round(hours) : 0,
        };
      });
  }

  const hasReturns = timesheet.entryReturns.length > 0;
  const resubmitted = isResubmitted({ submissionVersion: timesheet.submissionVersion, hasReturns });
  const status = deriveWorkflowStatus({
    status: timesheet.status,
    submissionVersion: timesheet.submissionVersion,
    hasReturns,
    steps: view.steps,
  });
  const actionable: MyStep[] =
    timesheet.status === "SUBMITTED"
      ? view.actionable.map((step) => ({
          id: step.id,
          version: step.version,
          kind: step.kind,
          scope: scopeLabel(step),
          status: step.status,
          entryIds: visible
            .filter((e) =>
              step.kind === "PROJECT" ? e.projectId === step.projectId : step.kind === "INTERNAL" ? e.projectId === null : true,
            )
            .map((e) => e.id),
        }))
      : [];

  let blockedReason: string | null = null;
  if (timesheet.status === "APPROVED") blockedReason = "This week is approved and locked.";
  else if (actionable.length === 0) {
    const myFinal = view.mine.find((step) => step.kind === "FINAL");
    if (myFinal?.status === "WAITING") {
      const waiting = finalPrerequisites(view.steps)
        .filter((step) => step.status !== "APPROVED")
        .map((step) => `${scopeLabel(step)} (${step.reviewer?.fullName ?? "no reviewer"}, ${REVIEW_STATUS_LABELS[step.status].toLowerCase()})`);
      blockedReason = view.steps.some((s) => s.status === "CHANGES_REQUESTED")
        ? "Changes were requested. The final review opens after the corrections are resubmitted and approved."
        : `The final review opens when these are approved: ${waiting.join("; ")}.`;
    } else if (view.mine.some((step) => step.status === "CHANGES_REQUESTED")) {
      blockedReason = `You requested changes. Waiting for ${timesheet.employee.fullName} to correct and resubmit.`;
    } else if (view.mine.length > 0 && view.mine.every((step) => step.status === "APPROVED")) {
      blockedReason = "You've approved your part. Other reviews are still open.";
    } else if (view.mine.some((step) => step.issue)) {
      blockedReason = "This review can't be done until the routing issue is fixed.";
    } else {
      blockedReason = "There's nothing for you to decide on this week.";
    }
  }

  const warnings: Warning[] = [];
  const long = days.filter((day) => day.long);
  if (long.length) {
    warnings.push({
      code: "LONG_DAY",
      label: WARNING_LABELS.LONG_DAY,
      detail: `${long.map((d) => d.label).join(", ")}: over ${APPROVAL_RULES.longDayHours} h recorded in total. A warning only.`,
    });
  }
  if (resubmitted && timesheet.status === "SUBMITTED") {
    warnings.push({
      code: "RESUBMITTED",
      label: WARNING_LABELS.RESUBMITTED,
      detail: `This is version ${timesheet.submissionVersion}. Corrected entries show their previous values.`,
    });
  }
  const issue = view.steps.find(hasRoutingIssue);
  if (issue) {
    warnings.push({
      code: "ROUTING_ISSUE",
      label: WARNING_LABELS.ROUTING_ISSUE,
      detail: view.full ? (issue.issue ?? "") : "A reviewer is missing for another part of this week.",
    });
  }

  const shownSteps = view.full ? view.steps : view.mine;
  return {
    timesheetId: timesheet.id,
    weekStart: dateString(timesheet.weekStart),
    weekLabel: weekRangeLabel(dateString(timesheet.weekStart)),
    submissionVersion: timesheet.submissionVersion,
    resubmitted,
    submittedAt: iso(timesheet.submittedAt),
    employee: {
      name: timesheet.employee.fullName,
      employeeNo: timesheet.employee.employeeNo,
      jobTitle: timesheet.employee.jobTitle,
      department: timesheet.employee.department.name,
    },
    status,
    statusLabel: workflowLabel(status, view.steps),
    tone: workflowTone(status),
    view: view.full ? "full" : "partial",
    isFinalReviewer: view.mine.some((step) => step.kind === "FINAL"),
    actionable,
    completesOnApprove:
      actionable.length > 0 &&
      view.steps.every(
        (step) =>
          step.status === "APPROVED" ||
          actionable.some((mine) => mine.id === step.id) ||
          // the final decision also approves the final reviewer's own steps
          (actionable.some((mine) => mine.kind === "FINAL") &&
            step.reviewerId === viewer.id &&
            step.status === "PENDING"),
      ),
    blockedReason,
    days,
    entries,
    projects,
    totals: {
      reviewed: round(visible.reduce((s, e) => s + e.h, 0)),
      all: round(all.reduce((s, e) => s + e.h, 0)),
      // Measured the way My timesheet does: old calendar entries count each
      // day's clock time plus its paid break; grid entries count their hours
      reported: round(
        reportedHours(
          all
            .filter((e) => e.startTime && e.endTime)
            .map((e) => ({
              id: e.id,
              date: dateString(e.date),
              start: e.startTime!,
              end: e.endTime!,
              title: "",
              note: "",
              source: e.source,
            })),
        ) +
          all
            .filter((e) => !(e.startTime && e.endTime))
            .reduce((s, e) => s + e.h, 0),
      ),
      // 35 h less 7 h per weekday non-working day, as on My timesheet
      weeklyTarget: weeklyTargetHours(
        dateString(timesheet.weekStart),
        nonWorkingDateSet(
          await loadNonWorkingDays(
            dateString(timesheet.weekStart),
            addDays(dateString(timesheet.weekStart), 6),
          ),
        ),
      ),
    },
    steps: shownSteps.map((step) => stepView(step, now)),
    warnings,
    history: await loadHistory(timesheet.id, view.sees, view.full),
  };
}

// ---------------------------------------------------------------------------
// My timesheet: the employee's own progress
// ---------------------------------------------------------------------------

export interface ReturnView {
  id: string;
  entryId: string | null;
  reason: string;
  by: string;
  at: string;
  corrected: boolean;
  removed: boolean;
  previous: { date: string; start: string | null; end: string | null; title: string; description: string; projectName: string };
}

export interface WeekApproval {
  timesheetId: string;
  submissionVersion: number;
  status: WorkflowStatus;
  label: string;
  tone: StatusTone;
  nextAction: string;
  steps: StepView[];
  returns: ReturnView[];
  canResubmit: boolean;
  /** No reviewer has acted, so the employee can still take the week back */
  canRecall: boolean;
  canReroute: boolean;
  history: HistoryEvent[];
}

export async function loadWeekApprovals(
  employeeId: string,
  timesheetIds: string[],
  now: Date = new Date(),
): Promise<Map<string, WeekApproval>> {
  const result = new Map<string, WeekApproval>();
  if (timesheetIds.length === 0) return result;
  const timesheets = await prisma.timesheet.findMany({
    where: { id: { in: timesheetIds }, employeeId, status: { not: "DRAFT" } },
    include: {
      reviews: { include: REVIEW_INCLUDE, orderBy: { createdAt: "asc" } },
      entryReturns: {
        where: { resolvedAt: null },
        include: { requestedBy: { select: { fullName: true } } },
        orderBy: { requestedAt: "asc" },
      },
      // Resolved ones too, unlike entryReturns above
      _count: { select: { entryReturns: true } },
    },
  });
  for (const timesheet of timesheets) {
    const steps = activeSteps(timesheet.reviews);
    const hasReturns = timesheet._count.entryReturns > 0;
    const status = deriveWorkflowStatus({
      status: timesheet.status,
      submissionVersion: timesheet.submissionVersion,
      hasReturns,
      steps,
    });
    const pending = steps.filter((step) => step.status === "PENDING" && !step.issue);
    const names = pending.map(
      (step) =>
        `${step.reviewer?.fullName ?? "HR"} (${REVIEWER_ROLE_LABELS[step.reviewerRole as ReviewerRole]}, ${scopeLabel(step)})`,
    );
    const issues = steps.filter(hasRoutingIssue).map((step) => step.issue as string);
    const nextAction =
      status === "APPROVED"
        ? "Approved and locked. Nobody needs to act."
        : status === "SENT_BACK"
          ? "Sent back. Change it and submit it again."
          : status === "NOT_ROUTED"
            ? "Submitted before step-by-step approval. Choose Check routing to send it to its reviewers."
            : status === "ROUTING_ISSUE"
              ? `${issues.join(" ")} Then choose Check routing.`
              : status === "CHANGES_REQUESTED"
                ? "You need to act: correct the entries sent back to you, then resubmit."
                : `Waiting on ${names.join(" and ") || "the final review"}.`;
    const returns: ReturnView[] = timesheet.entryReturns.map((r) => {
      const prev = r.previous as Record<string, unknown>;
      return {
        id: r.id,
        entryId: r.entryId,
        reason: r.reason,
        by: r.requestedBy.fullName,
        at: r.requestedAt.toISOString(),
        corrected: r.correctedAt !== null,
        removed: r.removedAt !== null,
        previous: {
          date: String(prev.date ?? ""),
          start: (prev.startTime as string | null) ?? null,
          end: (prev.endTime as string | null) ?? null,
          title: String(prev.title ?? ""),
          description: String(prev.description ?? ""),
          projectName: (prev.projectName as string | null) ?? "Internal work",
        },
      };
    });
    result.set(timesheet.id, {
      timesheetId: timesheet.id,
      submissionVersion: timesheet.submissionVersion,
      status,
      label: workflowLabel(status, steps),
      tone: workflowTone(status),
      nextAction,
      steps: steps.map((step) => stepView(step, now)),
      returns,
      canResubmit: status === "CHANGES_REQUESTED",
      canRecall: canRecall({
        status: timesheet.status,
        steps: timesheet.reviews,
        hasReturns,
        submittedFrom: await lastSubmittedFrom(prisma, timesheet.id),
        submittedAt: timesheet.submittedAt,
        now,
      }),
      canReroute: status === "ROUTING_ISSUE" || status === "NOT_ROUTED",
      history: await loadHistory(timesheet.id, () => true, true),
    });
  }
  return result;
}

/**
 * Bulk approval re-checks each submission on the server: it must still be
 * waiting on this viewer with exactly the steps the page showed, and have no
 * warning that needs a closer look. Returns why not, or null when fine.
 */
export async function bulkIneligibility(
  viewer: Viewer,
  target: { timesheetId: string; submissionVersion: number; steps: { id: string; version: number }[] },
): Promise<string | null> {
  const timesheet = await prisma.timesheet.findUnique({
    where: { id: target.timesheetId },
    include: {
      reviews: { include: REVIEW_INCLUDE },
      entries: { select: { date: true, projectId: true, hours: true, startTime: true, endTime: true } },
      _count: { select: { entryReturns: true } },
    },
  });
  if (!timesheet || timesheet.employeeId === viewer.id) return "Not found";
  if (timesheet.status !== "SUBMITTED") return "Already processed";
  if (timesheet.submissionVersion !== target.submissionVersion) return "Changed since the page loaded";
  const view = perspective(viewer, timesheet.reviews);
  const wanted = new Set(target.steps.map((step) => `${step.id}:${step.version}`));
  const actual = new Set(view.actionable.map((step) => `${step.id}:${step.version}`));
  if (actual.size === 0) return "Not waiting on you";
  if (wanted.size !== actual.size || [...actual].some((key) => !wanted.has(key))) {
    return "Changed since the page loaded";
  }
  const codes: WarningCode[] = [];
  const entries = timesheet.entries.map((e) => ({ date: dateString(e.date), hours: entryHours(e) }));
  if (longDays(dailyRecordedHours(entries)).length > 0) codes.push("LONG_DAY");
  if (
    isResubmitted({
      submissionVersion: timesheet.submissionVersion,
      hasReturns: timesheet._count.entryReturns > 0,
    })
  ) {
    codes.push("RESUBMITTED");
  }
  if (view.steps.some(hasRoutingIssue)) codes.push("ROUTING_ISSUE");
  if (view.steps.some((s) => s.kind === "EXCEPTION" && s.status !== "APPROVED")) codes.push("EXCEPTION");
  return blocksBulkApproval(codes) ? "Has warnings: open it to review" : null;
}
