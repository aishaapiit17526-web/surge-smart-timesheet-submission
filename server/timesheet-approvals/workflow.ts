// Server only: every write of the approval workflow. Each function runs in
// one transaction with a per-timesheet lock, and checks who is acting, the
// timesheet's state and the version the person saw, so double clicks, two
// reviewers at once and stale pages can't approve twice or act on old data.
// No Next.js imports, so the demo seed can reuse it.
import { createHash } from "node:crypto";
import type {
  CalendarNotificationType,
  Prisma,
  PrismaClient,
} from "@/generated/prisma/client";
import {
  APPROVAL_RULES,
  REVIEWER_ROLE_LABELS,
  type ApprovalRules,
} from "@/lib/timesheet/approval-rules";
import {
  planApprovalRoute,
  type PlannedStep,
  type RoutingInput,
} from "@/lib/timesheet/approval-routing";
import {
  activeSteps,
  RECALL_WINDOW_HOURS,
  canRecall,
  canonicalEntries,
  dailyRecordedHours,
  entriesInScope,
  finalStatusFor,
  finalStep,
  isFullyApproved,
  type FingerprintEntry,
} from "@/lib/timesheet/approval-status";
import { keepCalendarLinks } from "@/lib/timesheet/calendar-links";
import { takeOffCellActivities } from "@/server/timesheet/calendar-off";
import { formatDuration, hoursShortOfTarget } from "@/lib/timesheet/grid";
import { addDays, durationHours, weekRangeLabel } from "@/lib/timesheet/week";
import {
  nonWorkingDateSet,
  weeklyTargetHours,
} from "@/lib/timesheet/working-days";

type Tx = Prisma.TransactionClient;
export type Db = PrismaClient;
export type WorkflowResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
export const STALE =
  "This timesheet changed since you opened it. Reload the page to see the latest version.";
const REVIEWER_ACTED =
  "A reviewer has already acted on this timesheet, so it can't be recalled.";

/** Thrown inside a transaction to roll it back with a message for the person */
class WorkflowError extends Error {}

async function run<T extends object>(
  db: Db,
  work: (tx: Tx) => Promise<T>,
): Promise<WorkflowResult<T>> {
  try {
    const value = await db.$transaction(work, TX_OPTIONS);
    return { ok: true, ...value };
  } catch (error) {
    if (error instanceof WorkflowError) return { ok: false, error: error.message };
    throw error;
  }
}

/** One writer per timesheet at a time, until the transaction ends */
export async function lockTimesheet(tx: Tx, timesheetId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"timesheet:" + timesheetId}))`;
}

const dateString = (date: Date) => date.toISOString().slice(0, 10);

type DbEntry = {
  id: string;
  date: Date;
  startTime: string | null;
  endTime: string | null;
  hours: Prisma.Decimal | null;
  title: string;
  description: string;
  projectId: string | null;
};

export function entryHours(entry: {
  hours: Prisma.Decimal | number | null;
  startTime: string | null;
  endTime: string | null;
}): number {
  if (entry.hours !== null) return Number(entry.hours);
  return entry.startTime && entry.endTime
    ? durationHours(entry.startTime, entry.endTime)
    : 0;
}

function toFingerprintEntry(entry: DbEntry): FingerprintEntry {
  return {
    id: entry.id,
    date: dateString(entry.date),
    startTime: entry.startTime,
    endTime: entry.endTime,
    hours: entryHours(entry),
    title: entry.title,
    description: entry.description,
    projectId: entry.projectId,
  };
}

export function fingerprint(entries: FingerprintEntry[]): string {
  return createHash("sha256").update(canonicalEntries(entries)).digest("hex");
}

// ---------------------------------------------------------------------------
// Routing facts, authority and notifications
// ---------------------------------------------------------------------------

const PERSON = { select: { id: true, fullName: true, isActive: true } } as const;

async function loadRouting(tx: Tx, timesheetId: string) {
  const timesheet = await tx.timesheet.findUniqueOrThrow({
    where: { id: timesheetId },
    include: {
      employee: {
        include: {
          department: {
            include: {
              head: PERSON,
              timesheetSeniorReviewer: { include: { reviewer: PERSON } },
            },
          },
        },
      },
      entries: {
        include: {
          project: { select: { id: true, name: true, manager: PERSON } },
        },
      },
    },
  });
  const hr = await tx.employeeProfile.findMany({
    where: { systemRole: "HR", isActive: true },
    select: { id: true },
  });

  const { employee } = timesheet;
  const entries = timesheet.entries.map(toFingerprintEntry);
  const projects = new Map<string, RoutingInput["projects"][number]>();
  for (const entry of timesheet.entries) {
    if (!entry.project) continue;
    const { manager } = entry.project;
    projects.set(entry.project.id, {
      id: entry.project.id,
      name: entry.project.name,
      manager: {
        id: manager.id,
        name: manager.fullName,
        isActive: manager.isActive,
      },
    });
  }
  const person = (p: { id: string; fullName: string; isActive: boolean }) => ({
    id: p.id,
    name: p.fullName,
    isActive: p.isActive,
  });
  const senior = employee.department.timesheetSeniorReviewer?.reviewer;

  const input: RoutingInput = {
    submitter: { id: employee.id, name: employee.fullName },
    department: {
      id: employee.department.id,
      name: employee.department.name,
      head: employee.department.head ? person(employee.department.head) : null,
    },
    seniorReviewer: senior ? person(senior) : null,
    projects: [...projects.values()],
    hasInternalHours: entries.some((entry) => entry.projectId === null),
    dailyHours: dailyRecordedHours(entries),
    hrReviewerIds: hr.map((h) => h.id),
  };
  return { timesheet, input, entries, hrIds: input.hrReviewerIds };
}

/**
 * Can `actorId` decide this step now? Checked against today's records, not
 * only the stored reviewer: a PM who was replaced, or a Department Head who
 * moved, loses the step.
 */
async function canDecide(
  tx: Tx,
  actor: { id: string; systemRole: string },
  step: {
    reviewerId: string | null;
    reviewerRole: string;
    projectId: string | null;
  },
  owner: { id: string; departmentId: string },
): Promise<boolean> {
  if (actor.id === owner.id) return false; // never your own hours
  if (step.reviewerRole === "HR" && step.reviewerId === null) {
    return actor.systemRole === "HR";
  }
  if (step.reviewerId !== actor.id) return false;

  switch (step.reviewerRole) {
    case "PROJECT_MANAGER": {
      if (!step.projectId) return false;
      const project = await tx.project.findUnique({
        where: { id: step.projectId },
        select: { managerId: true },
      });
      return project?.managerId === actor.id;
    }
    case "DEPARTMENT_HEAD": {
      const department = await tx.department.findUnique({
        where: { id: owner.departmentId },
        select: { headId: true },
      });
      return department?.headId === actor.id;
    }
    case "SENIOR_REVIEWER": {
      const config = await tx.timesheetSeniorReviewer.findUnique({
        where: { departmentId: owner.departmentId },
        select: { reviewerId: true },
      });
      return config?.reviewerId === actor.id;
    }
    default:
      return false;
  }
}

async function notify(
  tx: Tx,
  recipientIds: Iterable<string>,
  note: {
    type: CalendarNotificationType;
    title: string;
    body: string;
    linkPath: string;
  },
) {
  const data = [...new Set(recipientIds)].map((recipientId) => ({
    recipientId,
    type: note.type,
    commitmentId: null,
    title: note.title.slice(0, 300),
    body: note.body.slice(0, 1000),
    linkPath: note.linkPath,
  }));
  if (data.length) await tx.calendarNotification.createMany({ data });
}

/** Reviewers to tell about steps that just opened (the HR pool for HR) */
function recipientsOf(
  steps: { reviewerId: string | null; reviewerRole: string }[],
  hrIds: string[],
  ownerId: string,
): string[] {
  return steps
    .flatMap((step) =>
      step.reviewerId
        ? [step.reviewerId]
        : step.reviewerRole === "HR"
          ? hrIds
          : [],
    )
    .filter((id) => id !== ownerId);
}

async function audit(
  tx: Tx,
  at: Date,
  actorId: string,
  action: string,
  timesheetId: string,
  details: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: {
      actorId,
      action,
      entityType: "Timesheet",
      entityId: timesheetId,
      details,
      createdAt: at,
    },
  });
}

/**
 * The status a week was last submitted from: "DRAFT", or "REJECTED" when a
 * reviewer had sent the whole week back. Null for weeks submitted before
 * submissions were written to the history.
 */
export async function lastSubmittedFrom(
  tx: Tx,
  timesheetId: string,
): Promise<string | null> {
  const event = await tx.auditLog.findFirst({
    where: {
      entityType: "Timesheet",
      entityId: timesheetId,
      action: "TIMESHEET_SUBMITTED",
    },
    orderBy: { createdAt: "desc" },
    select: { details: true },
  });
  const from = (event?.details as Record<string, unknown> | null | undefined)?.fromStatus;
  return typeof from === "string" ? from : null;
}

/** The role an actor acted in, for the history */
function actorRoleOf(step: { reviewerRole: string }): string {
  return REVIEWER_ROLE_LABELS[step.reviewerRole as keyof typeof REVIEWER_ROLE_LABELS] ?? step.reviewerRole;
}

// ---------------------------------------------------------------------------
// Steps from a plan
// ---------------------------------------------------------------------------

type StepRow = Awaited<ReturnType<Tx["timesheetReview"]["findMany"]>>[number];

/**
 * Saves a plan's steps for a timesheet. An approved step stays approved if
 * its entries haven't changed; everything else (re)opens. Steps that left
 * the plan become SUPERSEDED. The final step opens once the steps before it
 * are approved. Returns the steps that just became PENDING.
 */
async function applyPlan(
  tx: Tx,
  timesheetId: string,
  plan: PlannedStep[],
  entries: FingerprintEntry[],
  now: Date,
  options: { reopenChangesRequested: boolean },
): Promise<StepRow[]> {
  const existing = await tx.timesheetReview.findMany({ where: { timesheetId } });
  const byKey = new Map(existing.map((step) => [step.scopeKey, step]));
  const planned = new Set(plan.map((step) => step.scopeKey));
  const opened: StepRow[] = [];

  for (const step of existing) {
    if (!planned.has(step.scopeKey) && step.status !== "SUPERSEDED") {
      await tx.timesheetReview.update({
        where: { id: step.id },
        data: { status: "SUPERSEDED", version: { increment: 1 } },
      });
    }
  }

  for (const step of plan) {
    const current = byKey.get(step.scopeKey);
    const isFinal = step.kind === "FINAL";
    const fields = {
      kind: step.kind,
      projectId: step.projectId,
      reviewerId: step.reviewerId,
      reviewerRole: step.reviewerRole,
      note: step.note,
      issue: step.issue,
    };
    const open = {
      ...fields,
      status: isFinal ? ("WAITING" as const) : ("PENDING" as const),
      activatedAt: isFinal ? null : now,
      decidedById: null,
      decidedAt: null,
      comment: null,
      approvedFingerprint: null,
    };

    if (!current) {
      const created = await tx.timesheetReview.create({
        data: { timesheetId, scopeKey: step.scopeKey, ...open },
      });
      if (created.status === "PENDING") opened.push(created);
      continue;
    }

    const unchanged =
      current.approvedFingerprint ===
      fingerprint(entriesInScope(entries, step));
    const sameReviewer =
      current.reviewerId === step.reviewerId && current.issue === step.issue;
    if (current.status === "APPROVED" && !isFinal && unchanged) continue;
    if (current.status === "CHANGES_REQUESTED" && !options.reopenChangesRequested) {
      continue;
    }
    if (
      (current.status === "PENDING" || current.status === "WAITING") &&
      sameReviewer
    ) {
      continue;
    }
    const updated = await tx.timesheetReview.update({
      where: { id: current.id },
      data: { ...open, version: { increment: 1 } },
    });
    if (updated.status === "PENDING") opened.push(updated);
  }

  const final = await refreshFinal(tx, timesheetId, now);
  if (final) opened.push(final);
  return opened;
}

/** Opens (or closes) the final step to match the steps before it */
async function refreshFinal(
  tx: Tx,
  timesheetId: string,
  now: Date,
): Promise<StepRow | null> {
  const steps = await tx.timesheetReview.findMany({ where: { timesheetId } });
  const final = finalStep(steps);
  if (!final || (final.status !== "WAITING" && final.status !== "PENDING")) {
    return null;
  }
  const next = finalStatusFor(steps);
  if (next === final.status) return null;
  const updated = await tx.timesheetReview.update({
    where: { id: final.id },
    data: {
      status: next,
      activatedAt: next === "PENDING" ? now : null,
      version: { increment: 1 },
    },
  });
  return next === "PENDING" ? updated : null;
}

const scopeName = (step: { kind: string; project?: { name: string } | null }) =>
  step.kind === "PROJECT"
    ? (step.project?.name ?? "Project")
    : step.kind === "INTERNAL"
      ? "Internal work"
      : step.kind === "FINAL"
        ? "Whole week"
        : "HR exception";

const reviewLink = (timesheetId: string) => `/approvals/${timesheetId}`;
const timesheetLink = (weekStart: string) => `/timesheet?week=${weekStart}`;

// ---------------------------------------------------------------------------
// Employee: submit, recall, correct, resubmit, check routing
// ---------------------------------------------------------------------------

/** Submits a week once; works out and saves its review steps. */
export async function submitForApproval(
  db: Db,
  employeeId: string,
  weekStart: string,
  now: Date = new Date(),
  rules: ApprovalRules = APPROVAL_RULES,
): Promise<WorkflowResult<{ timesheetId: string; issues: string[] }>> {
  return run(db, async (tx) => {
    const found = await tx.timesheet.findUnique({
      where: {
        employeeId_weekStart: {
          employeeId,
          weekStart: new Date(`${weekStart}T00:00:00Z`),
        },
      },
      select: { id: true },
    });
    if (!found) throw new WorkflowError("Add some time before submitting this week.");
    await lockTimesheet(tx, found.id);

    const { timesheet, input, entries, hrIds } = await loadRouting(tx, found.id);
    if (entries.length === 0) {
      throw new WorkflowError("Add some time before submitting this week.");
    }
    if (timesheet.status !== "DRAFT" && timesheet.status !== "REJECTED") {
      throw new WorkflowError("This week has already been submitted.");
    }

    // A week needs its target hours (35, less 7 for each holiday) first
    const logged = await tx.timesheetEntry.findMany({
      where: { timesheetId: timesheet.id },
      select: { hours: true, startTime: true, endTime: true },
    });
    const holidays = await tx.nonWorkingDay.findMany({
      where: {
        date: {
          gte: new Date(`${weekStart}T00:00:00Z`),
          lte: new Date(`${addDays(weekStart, 6)}T00:00:00Z`),
        },
      },
      select: { date: true },
    });
    const short = hoursShortOfTarget(
      logged.reduce((sum, entry) => sum + entryHours(entry), 0),
      weeklyTargetHours(weekStart, nonWorkingDateSet(holidays.map((d) => ({ date: dateString(d.date) })))),
    );
    if (short > 0) {
      throw new WorkflowError(
        `Add ${formatDuration(short)} more before submitting. A week needs its full hours.`,
      );
    }

    const plan = planApprovalRoute(input, rules);
    const version = timesheet.submissionVersion + 1;
    await tx.timesheet.update({
      where: { id: timesheet.id },
      data: {
        status: "SUBMITTED",
        submittedAt: now,
        submissionVersion: version,
        decidedById: null,
        decidedAt: null,
        comment: null,
      },
    });
    const opened = await applyPlan(tx, timesheet.id, plan, entries, now, {
      reopenChangesRequested: true,
    });

    await audit(tx, now, employeeId, "TIMESHEET_SUBMITTED", timesheet.id, {
      actorRole: "Employee",
      fromStatus: timesheet.status,
      toStatus: "SUBMITTED",
      version,
      // A week sent back under the old single-step flow keeps its old note here
      ...(timesheet.comment ? { previousComment: timesheet.comment } : {}),
    });

    const week = weekRangeLabel(weekStart);
    await notify(tx, recipientsOf(opened, hrIds, employeeId), {
      type: "TIMESHEET_REVIEW_ASSIGNED",
      title: `Timesheet to review: ${timesheet.employee.fullName}`,
      body: `${timesheet.employee.fullName} submitted ${week}. It's waiting for your review.`,
      linkPath: reviewLink(timesheet.id),
    });
    await notify(tx, [employeeId], {
      type: "TIMESHEET_SUBMITTED",
      title: "Timesheet submitted",
      body: `${week} was sent to ${plan.length === 1 ? "1 reviewer" : `${plan.length} review steps`}.`,
      linkPath: timesheetLink(weekStart),
    });

    return {
      timesheetId: timesheet.id,
      issues: plan.flatMap((step) => (step.issue ? [step.issue] : [])),
    };
  });
}

/**
 * Takes a submitted week back to a draft, as long as no reviewer has acted.
 * The version stays as it is, so a reviewer's open page can't approve the
 * week, and the review steps are superseded, so submitting again opens them
 * (and their overdue clock) from the start. The time entries aren't touched.
 */
export async function recallTimesheet(
  db: Db,
  employeeId: string,
  timesheetId: string,
  expectedVersion: number,
  now: Date = new Date(),
): Promise<WorkflowResult> {
  return run(db, async (tx) => {
    await lockTimesheet(tx, timesheetId);
    const timesheet = await tx.timesheet.findUnique({
      where: { id: timesheetId },
      include: {
        employee: { select: { fullName: true } },
        reviews: true,
        _count: { select: { entryReturns: true } },
      },
    });
    if (!timesheet || timesheet.employeeId !== employeeId) {
      throw new WorkflowError("This timesheet no longer exists.");
    }
    if (timesheet.submissionVersion !== expectedVersion) throw new WorkflowError(STALE);
    if (
      !canRecall({
        status: timesheet.status,
        steps: timesheet.reviews,
        hasReturns: timesheet._count.entryReturns > 0,
        submittedFrom: await lastSubmittedFrom(tx, timesheetId),
        submittedAt: timesheet.submittedAt,
        now,
      })
    ) {
      // Already a draft, e.g. recalled in another tab: no reviewer did that
      if (timesheet.status === "DRAFT") throw new WorkflowError(STALE);
      const late =
        timesheet.submittedAt &&
        now.getTime() - timesheet.submittedAt.getTime() >
          RECALL_WINDOW_HOURS * 60 * 60 * 1000;
      throw new WorkflowError(
        late
          ? `A timesheet can only be recalled within ${RECALL_WINDOW_HOURS} hours of submitting it.`
          : REVIEWER_ACTED,
      );
    }

    const active = activeSteps(timesheet.reviews);
    const pending = active.filter((step) => step.status === "PENDING");
    await tx.timesheet.update({
      where: { id: timesheetId },
      data: { status: "DRAFT", submittedAt: null },
    });
    await tx.timesheetReview.updateMany({
      where: { id: { in: active.map((step) => step.id) } },
      data: { status: "SUPERSEDED", version: { increment: 1 } },
    });

    await audit(tx, now, employeeId, "TIMESHEET_RECALLED", timesheetId, {
      actorRole: "Employee",
      fromStatus: "SUBMITTED",
      toStatus: "DRAFT",
      version: timesheet.submissionVersion,
    });

    const hr = await tx.employeeProfile.findMany({
      where: { systemRole: "HR", isActive: true },
      select: { id: true },
    });
    const name = timesheet.employee.fullName;
    const week = weekRangeLabel(dateString(timesheet.weekStart));
    await notify(tx, recipientsOf(pending, hr.map((h) => h.id), employeeId), {
      type: "TIMESHEET_RECALLED",
      title: `Timesheet recalled: ${name}`,
      body: `${name} recalled ${week}. You don't need to review it.`,
      // Not the review page: it can't be opened while the week is a draft
      linkPath: "/approvals",
    });
    return {};
  });
}

export interface CorrectionInput {
  date: string;
  start: string;
  end: string;
  title: string;
  note: string;
  projectId: string | null;
}

async function openReturnsFor(tx: Tx, entryId: string) {
  return tx.timesheetEntryReturn.findMany({
    where: { entryId, resolvedAt: null, removedAt: null },
  });
}

/** Changes an entry a reviewer sent back. Other entries stay locked. */
export async function correctReturnedEntry(
  db: Db,
  employeeId: string,
  entryId: string,
  input: CorrectionInput,
  now: Date = new Date(),
): Promise<WorkflowResult> {
  return run(db, async (tx) => {
    const found = await tx.timesheetEntry.findUnique({
      where: { id: entryId },
      select: { timesheetId: true },
    });
    if (!found) throw new WorkflowError("This entry no longer exists.");
    await lockTimesheet(tx, found.timesheetId);

    const entry = await tx.timesheetEntry.findUniqueOrThrow({
      where: { id: entryId },
      include: { timesheet: true },
    });
    if (entry.timesheet.employeeId !== employeeId) {
      throw new WorkflowError("This entry no longer exists.");
    }
    const returns = await openReturnsFor(tx, entryId);
    if (entry.timesheet.status !== "SUBMITTED" || returns.length === 0) {
      throw new WorkflowError(
        "This entry is locked. Only entries a reviewer sent back can be changed.",
      );
    }
    const weekStart = dateString(entry.timesheet.weekStart);
    const before = toFingerprintEntry(entry);
    const updated = await tx.timesheetEntry.update({
      where: { id: entryId },
      data: {
        date: new Date(`${input.date}T00:00:00Z`),
        startTime: input.start,
        endTime: input.end,
        hours: durationHours(input.start, input.end),
        title: input.title.trim(),
        description: input.note.trim(),
        projectId: input.projectId,
        editedByUser: true,
      },
    });
    await tx.timesheetEntryReturn.updateMany({
      where: { id: { in: returns.map((r) => r.id) } },
      data: { correctedAt: now },
    });
    await audit(tx, now, employeeId, "TIMESHEET_ENTRY_CORRECTED", entry.timesheetId, {
      actorRole: "Employee",
      weekStart,
      entryId,
      before: { ...before },
      after: { ...toFingerprintEntry(updated) },
      projectIds: [...new Set([before.projectId, updated.projectId])],
    });
    return {};
  });
}

/** Removes an entry a reviewer sent back */
export async function removeReturnedEntry(
  db: Db,
  employeeId: string,
  entryId: string,
  now: Date = new Date(),
): Promise<WorkflowResult> {
  return run(db, async (tx) => {
    const found = await tx.timesheetEntry.findUnique({
      where: { id: entryId },
      select: { timesheetId: true },
    });
    if (!found) throw new WorkflowError("This entry no longer exists.");
    await lockTimesheet(tx, found.timesheetId);

    const entry = await tx.timesheetEntry.findUniqueOrThrow({
      where: { id: entryId },
      include: { timesheet: true },
    });
    const returns = await openReturnsFor(tx, entryId);
    if (
      entry.timesheet.employeeId !== employeeId ||
      entry.timesheet.status !== "SUBMITTED" ||
      returns.length === 0
    ) {
      throw new WorkflowError(
        "This entry is locked. Only entries a reviewer sent back can be removed.",
      );
    }
    await tx.timesheetEntryReturn.updateMany({
      where: { id: { in: returns.map((r) => r.id) } },
      data: { removedAt: now, correctedAt: now },
    });
    const before = toFingerprintEntry(entry);
    await takeOffCellActivities(tx, entryId, now);
    await tx.timesheetEntry.delete({ where: { id: entryId } });
    await audit(tx, now, employeeId, "TIMESHEET_ENTRY_REMOVED", entry.timesheetId, {
      actorRole: "Employee",
      entryId,
      before: { ...before },
      projectIds: [before.projectId],
    });
    return {};
  });
}

/**
 * Changes the hours and notes of a grid cell a reviewer sent back. Other
 * cells stay locked. 0 hours removes the cell. The caller has checked the
 * values (lib/timesheet/grid.ts checkCell).
 */
export async function correctReturnedCell(
  db: Db,
  employeeId: string,
  entryId: string,
  input: {
    hours: number;
    notes: { hours: number; text: string; commitmentId?: string | null }[];
    description: string;
  },
  now: Date = new Date(),
): Promise<WorkflowResult> {
  return run(db, async (tx) => {
    const found = await tx.timesheetEntry.findUnique({
      where: { id: entryId },
      select: { timesheetId: true },
    });
    if (!found) throw new WorkflowError("This entry no longer exists.");
    await lockTimesheet(tx, found.timesheetId);

    const entry = await tx.timesheetEntry.findUniqueOrThrow({
      where: { id: entryId },
      include: { timesheet: true },
    });
    const returns = await openReturnsFor(tx, entryId);
    if (
      entry.timesheet.employeeId !== employeeId ||
      entry.timesheet.status !== "SUBMITTED" ||
      returns.length === 0
    ) {
      throw new WorkflowError(
        "This day is locked. Only the days a reviewer sent back can be changed.",
      );
    }
    const before = toFingerprintEntry(entry);

    if (input.hours === 0) {
      await tx.timesheetEntryReturn.updateMany({
        where: { id: { in: returns.map((r) => r.id) } },
        data: { removedAt: now, correctedAt: now },
      });
      await takeOffCellActivities(tx, entryId, now);
      await tx.timesheetEntry.delete({ where: { id: entryId } });
      await audit(tx, now, employeeId, "TIMESHEET_ENTRY_REMOVED", entry.timesheetId, {
        actorRole: "Employee",
        entryId,
        before: { ...before },
        projectIds: [before.projectId],
      });
      return {};
    }

    // Notes from the calendar keep their link (lib/timesheet/calendar-links.ts)
    const saved = await tx.timesheetEntryNote.findMany({
      where: { entryId },
      select: { commitmentId: true, scheduleVersion: true },
    });
    const notes = keepCalendarLinks(input.notes, saved);
    await tx.timesheetEntryNote.deleteMany({ where: { entryId } });
    const updated = await tx.timesheetEntry.update({
      where: { id: entryId },
      data: {
        hours: input.hours,
        description: input.description,
        editedByUser: true,
        notes: {
          create: notes.map((note, position) => ({
            hours: note.hours,
            text: note.text.trim(),
            position,
            commitmentId: note.commitmentId,
            scheduleVersion: note.scheduleVersion,
          })),
        },
      },
    });
    await tx.timesheetEntryReturn.updateMany({
      where: { id: { in: returns.map((r) => r.id) } },
      data: { correctedAt: now },
    });
    await audit(tx, now, employeeId, "TIMESHEET_ENTRY_CORRECTED", entry.timesheetId, {
      actorRole: "Employee",
      weekStart: dateString(entry.timesheet.weekStart),
      entryId,
      before: { ...before },
      after: { ...toFingerprintEntry(updated) },
      projectIds: [before.projectId],
    });
    return {};
  });
}

/**
 * Sends a corrected week back for review. Steps whose time didn't change
 * keep their approval; changed scopes, and the final review, open again.
 */
export async function resubmitCorrections(
  db: Db,
  employeeId: string,
  timesheetId: string,
  expectedVersion: number,
  message: string,
  now: Date = new Date(),
  rules: ApprovalRules = APPROVAL_RULES,
): Promise<WorkflowResult<{ reopened: number }>> {
  return run(db, async (tx) => {
    await lockTimesheet(tx, timesheetId);
    const { timesheet, input, entries, hrIds } = await loadRouting(tx, timesheetId);
    if (timesheet.employeeId !== employeeId) {
      throw new WorkflowError("This timesheet no longer exists.");
    }
    if (timesheet.submissionVersion !== expectedVersion) throw new WorkflowError(STALE);
    const steps = await tx.timesheetReview.findMany({ where: { timesheetId } });
    if (
      timesheet.status !== "SUBMITTED" ||
      !activeSteps(steps).some((step) => step.status === "CHANGES_REQUESTED")
    ) {
      throw new WorkflowError("Nothing in this week is waiting for corrections.");
    }
    if (entries.length === 0) {
      throw new WorkflowError("Add some time before resubmitting this week.");
    }

    const version = timesheet.submissionVersion + 1;
    const plan = planApprovalRoute(input, rules);
    await tx.timesheet.update({
      where: { id: timesheetId },
      data: { submissionVersion: version, submittedAt: now },
    });
    const opened = await applyPlan(tx, timesheetId, plan, entries, now, {
      reopenChangesRequested: true,
    });
    await tx.timesheetEntryReturn.updateMany({
      where: { timesheetId, resolvedAt: null },
      data: { resolvedAt: now },
    });

    await audit(tx, now, employeeId, "TIMESHEET_RESUBMITTED", timesheetId, {
      actorRole: "Employee",
      fromStatus: "CHANGES_REQUESTED",
      toStatus: "RESUBMITTED",
      version,
      comment: message.trim().slice(0, 2000) || null,
      reopened: opened.map((step) => ({
        scopeKey: step.scopeKey,
        projectId: step.projectId,
      })),
    });
    const week = weekRangeLabel(dateString(timesheet.weekStart));
    await notify(tx, recipientsOf(opened, hrIds, employeeId), {
      type: "TIMESHEET_RESUBMITTED",
      title: `Corrections resubmitted: ${timesheet.employee.fullName}`,
      body: `${timesheet.employee.fullName} corrected ${week} and sent it back for your review.`,
      linkPath: reviewLink(timesheetId),
    });
    return { reopened: opened.length };
  });
}

/**
 * Works out the reviewers again for steps nobody has decided, e.g. after a
 * new Department Head or project manager was set. Also routes a week
 * submitted before step-by-step approvals existed.
 */
export async function rerouteTimesheet(
  db: Db,
  actor: { id: string; systemRole: string },
  timesheetId: string,
  now: Date = new Date(),
  rules: ApprovalRules = APPROVAL_RULES,
): Promise<WorkflowResult<{ issues: string[] }>> {
  return run(db, async (tx) => {
    await lockTimesheet(tx, timesheetId);
    const { timesheet, input, entries, hrIds } = await loadRouting(tx, timesheetId);
    if (timesheet.employeeId !== actor.id && actor.systemRole !== "HR") {
      throw new WorkflowError("This timesheet no longer exists.");
    }
    if (timesheet.status !== "SUBMITTED") {
      throw new WorkflowError("Only a week that is in review can be routed again.");
    }
    const plan = planApprovalRoute(input, rules);
    if (timesheet.submissionVersion === 0) {
      await tx.timesheet.update({
        where: { id: timesheetId },
        data: { submissionVersion: 1 },
      });
    }
    const opened = await applyPlan(tx, timesheetId, plan, entries, now, {
      reopenChangesRequested: false,
    });
    await audit(tx, now, actor.id, "TIMESHEET_REROUTED", timesheetId, {
      actorRole: actor.id === timesheet.employeeId ? "Employee" : "HR",
      assigned: opened.map((step) => ({
        scopeKey: step.scopeKey,
        projectId: step.projectId,
      })),
    });
    await notify(tx, recipientsOf(opened, hrIds, timesheet.employeeId), {
      type: "TIMESHEET_REVIEW_ASSIGNED",
      title: `Timesheet to review: ${timesheet.employee.fullName}`,
      body: `${timesheet.employee.fullName}'s ${weekRangeLabel(dateString(timesheet.weekStart))} is waiting for your review.`,
      linkPath: reviewLink(timesheetId),
    });
    return { issues: plan.flatMap((step) => (step.issue ? [step.issue] : [])) };
  });
}

// ---------------------------------------------------------------------------
// Reviewers: approve and request changes
// ---------------------------------------------------------------------------

export interface DecisionTarget {
  timesheetId: string;
  submissionVersion: number;
  steps: { id: string; version: number }[];
}

/**
 * Approves the given steps. Approving the final review also approves the
 * final reviewer's own project or internal steps, so one decision covers
 * them (rule 8). When every step is approved the week is locked.
 */
export async function approveSteps(
  db: Db,
  actor: { id: string; systemRole: string },
  target: DecisionTarget,
  comment: string,
  now: Date = new Date(),
): Promise<WorkflowResult<{ finalized: boolean }>> {
  return run(db, async (tx) => {
    await lockTimesheet(tx, target.timesheetId);
    const timesheet = await tx.timesheet.findUnique({
      where: { id: target.timesheetId },
      include: {
        employee: { select: { id: true, fullName: true, departmentId: true } },
        entries: true,
        reviews: { include: { project: { select: { name: true } } } },
      },
    });
    if (!timesheet) throw new WorkflowError("This timesheet no longer exists.");
    if (timesheet.employeeId === actor.id) {
      throw new WorkflowError("You can't approve your own timesheet.");
    }
    if (timesheet.status !== "SUBMITTED") {
      throw new WorkflowError("This timesheet is no longer waiting for review.");
    }
    if (timesheet.submissionVersion !== target.submissionVersion) {
      throw new WorkflowError(STALE);
    }
    if (target.steps.length === 0) throw new WorkflowError("Choose what to approve.");

    const owner = { id: timesheet.employee.id, departmentId: timesheet.employee.departmentId };
    const chosen = target.steps.map((wanted) => {
      const step = timesheet.reviews.find((s) => s.id === wanted.id);
      if (!step || step.version !== wanted.version) throw new WorkflowError(STALE);
      if (step.status !== "PENDING" || step.issue) {
        throw new WorkflowError("One of these reviews is no longer waiting for you.");
      }
      return step;
    });
    // The final decision takes the final reviewer's own steps with it
    if (chosen.some((step) => step.kind === "FINAL")) {
      for (const step of timesheet.reviews) {
        if (
          step.status === "PENDING" &&
          step.kind !== "FINAL" &&
          step.kind !== "EXCEPTION" &&
          step.reviewerId === actor.id &&
          !chosen.includes(step)
        ) {
          chosen.push(step);
        }
      }
    }
    for (const step of chosen) {
      if (!(await canDecide(tx, actor, step, owner))) {
        throw new WorkflowError("You're not allowed to approve this review.");
      }
    }

    const entries = timesheet.entries.map(toFingerprintEntry);
    const text = comment.trim().slice(0, 2000) || null;
    for (const step of chosen) {
      const { count } = await tx.timesheetReview.updateMany({
        where: { id: step.id, version: step.version, status: "PENDING" },
        data: {
          status: "APPROVED",
          decidedById: actor.id,
          decidedAt: now,
          comment: text,
          approvedFingerprint: fingerprint(entriesInScope(entries, step)),
          version: { increment: 1 },
        },
      });
      if (count !== 1) throw new WorkflowError(STALE);
      await audit(tx, now, actor.id, "TIMESHEET_REVIEW_APPROVED", timesheet.id, {
        actorRole: actorRoleOf(step),
        scopeKey: step.scopeKey,
        scope: scopeName(step),
        projectId: step.projectId,
        fromStatus: "PENDING",
        toStatus: "APPROVED",
        comment: text,
        version: timesheet.submissionVersion,
      });
    }

    const hrIds = (
      await tx.employeeProfile.findMany({
        where: { systemRole: "HR", isActive: true },
        select: { id: true },
      })
    ).map((h) => h.id);
    const final = await refreshFinal(tx, timesheet.id, now);
    const week = weekRangeLabel(dateString(timesheet.weekStart));
    if (final && final.reviewerId !== actor.id) {
      await notify(tx, recipientsOf([final], hrIds, timesheet.employeeId), {
        type: "TIMESHEET_REVIEW_ASSIGNED",
        title: `Final review: ${timesheet.employee.fullName}`,
        body: `All earlier reviews of ${timesheet.employee.fullName}'s ${week} are approved. It's ready for your final review.`,
        linkPath: reviewLink(timesheet.id),
      });
    }

    const steps = await tx.timesheetReview.findMany({
      where: { timesheetId: timesheet.id },
    });
    if (!isFullyApproved(steps)) return { finalized: false };

    const { count } = await tx.timesheet.updateMany({
      where: {
        id: timesheet.id,
        status: "SUBMITTED",
        submissionVersion: timesheet.submissionVersion,
      },
      data: {
        status: "APPROVED",
        decidedById: actor.id,
        decidedAt: now,
        comment: text,
      },
    });
    if (count !== 1) throw new WorkflowError(STALE);
    await audit(tx, now, actor.id, "TIMESHEET_FINALIZED", timesheet.id, {
      actorRole: actorRoleOf(chosen[chosen.length - 1]),
      fromStatus: "SUBMITTED",
      toStatus: "APPROVED",
      version: timesheet.submissionVersion,
    });
    await notify(tx, [timesheet.employeeId], {
      type: "TIMESHEET_APPROVED",
      title: "Timesheet approved",
      body: `${week} is approved and locked.`,
      linkPath: timesheetLink(dateString(timesheet.weekStart)),
    });
    return { finalized: true };
  });
}

/**
 * Sends chosen entries back to the employee. Only those entries unlock;
 * other approvals stay as they are. The week is not rejected as a whole.
 */
export async function requestChanges(
  db: Db,
  actor: { id: string; systemRole: string },
  target: DecisionTarget,
  reason: string,
  entryIds: string[],
  now: Date = new Date(),
  rules: ApprovalRules = APPROVAL_RULES,
): Promise<WorkflowResult> {
  const text = reason.trim();
  if (text.length < rules.minChangeReasonLength) {
    return {
      ok: false,
      error: `Explain what needs to change (at least ${rules.minChangeReasonLength} characters).`,
    };
  }
  if (text.length > 2000) return { ok: false, error: "Keep the reason under 2000 characters." };
  const ids = [...new Set(entryIds)];
  if (ids.length === 0) return { ok: false, error: "Choose the entries that need changes." };
  if (target.steps.length !== 1) return { ok: false, error: "Choose one review." };

  return run(db, async (tx) => {
    await lockTimesheet(tx, target.timesheetId);
    const timesheet = await tx.timesheet.findUnique({
      where: { id: target.timesheetId },
      include: {
        employee: { select: { id: true, fullName: true, departmentId: true } },
        entries: { include: { project: { select: { name: true } } } },
        reviews: { include: { project: { select: { name: true } } } },
      },
    });
    if (!timesheet) throw new WorkflowError("This timesheet no longer exists.");
    if (timesheet.employeeId === actor.id) {
      throw new WorkflowError("You can't review your own timesheet.");
    }
    if (timesheet.status !== "SUBMITTED") {
      throw new WorkflowError("This timesheet is no longer waiting for review.");
    }
    if (timesheet.submissionVersion !== target.submissionVersion) {
      throw new WorkflowError(STALE);
    }
    const step = timesheet.reviews.find((s) => s.id === target.steps[0].id);
    if (!step || step.version !== target.steps[0].version) throw new WorkflowError(STALE);
    if (step.status !== "PENDING" || step.issue) {
      throw new WorkflowError("This review is no longer waiting for you.");
    }
    const owner = { id: timesheet.employee.id, departmentId: timesheet.employee.departmentId };
    if (!(await canDecide(tx, actor, step, owner))) {
      throw new WorkflowError("You're not allowed to review this.");
    }
    const inScope = new Set(entriesInScope(timesheet.entries, step).map((e) => e.id));
    const chosen = timesheet.entries.filter((entry) => ids.includes(entry.id));
    if (chosen.length !== ids.length || chosen.some((entry) => !inScope.has(entry.id))) {
      throw new WorkflowError("Some of the chosen entries aren't part of this review.");
    }

    const { count } = await tx.timesheetReview.updateMany({
      where: { id: step.id, version: step.version, status: "PENDING" },
      data: {
        status: "CHANGES_REQUESTED",
        decidedById: actor.id,
        decidedAt: now,
        comment: text,
        version: { increment: 1 },
      },
    });
    if (count !== 1) throw new WorkflowError(STALE);
    // The final review waits again until the corrections are approved
    await refreshFinal(tx, timesheet.id, now);

    await tx.timesheetEntryReturn.createMany({
      data: chosen.map((entry) => ({
        reviewId: step.id,
        timesheetId: timesheet.id,
        entryId: entry.id,
        reason: text,
        requestedById: actor.id,
        requestedAt: now,
        previous: {
          ...toFingerprintEntry(entry),
          projectName: entry.project?.name ?? null,
          source: entry.source,
        },
      })),
    });
    await audit(tx, now, actor.id, "TIMESHEET_CHANGES_REQUESTED", timesheet.id, {
      actorRole: actorRoleOf(step),
      scopeKey: step.scopeKey,
      scope: scopeName(step),
      projectId: step.projectId,
      fromStatus: "PENDING",
      toStatus: "CHANGES_REQUESTED",
      comment: text,
      version: timesheet.submissionVersion,
      entries: chosen.map((entry) => ({
        date: dateString(entry.date),
        title: entry.title,
        projectId: entry.projectId,
      })),
    });
    const weekStart = dateString(timesheet.weekStart);
    await notify(tx, [timesheet.employeeId], {
      type: "TIMESHEET_CHANGES_REQUESTED",
      title: "Changes requested on your timesheet",
      body: `${chosen.length === 1 ? "1 entry" : `${chosen.length} entries`} in ${weekRangeLabel(weekStart)} need changes: ${text}`,
      linkPath: timesheetLink(weekStart),
    });
    return {};
  });
}
