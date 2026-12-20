"use server";

import { refresh } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { isJiraIssueKey, jiraSourceRef } from "@/lib/connectors/jira-shared";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { loadLoggableProjects } from "@/lib/timesheet/load";
import {
  TIME_ZONE,
  checkNewEntry,
  durationHours,
  isValidDate,
  isValidTime,
  isWeekEditable,
  localDateTime,
  mondayOf,
  weekDates,
  type EntrySource,
  type NewEntryInput,
} from "@/lib/timesheet/week";
import {
  correctReturnedEntry,
  removeReturnedEntry,
  rerouteTimesheet,
  resubmitCorrections,
  submitForApproval,
} from "@/server/timesheet-approvals/workflow";

/*
 * Server Actions for My timesheet. The browser calls these, but anyone can
 * send a request to them directly, so each one checks who is signed in and
 * checks every value it is given. Nothing from the browser is trusted.
 */

export type ActionResult = { ok: true } | { ok: false; error: string };

const SOURCES: EntrySource[] = ["MANUAL", "JIRA", "GITHUB", "OUTLOOK"];
const INVALID: ActionResult = {
  ok: false,
  error: "Something in this entry isn't valid. Please check it and try again.",
};

/** "2026-12-14" -> the Date Prisma expects for a @db.Date column */
function toDbDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** The right kind of values, in the right format (not the business rules) */
function isWellFormed(input: NewEntryInput | undefined): input is NewEntryInput {
  return (
    isValidDate(input?.date) &&
    isValidTime(input.start) &&
    isValidTime(input.end) &&
    typeof input.title === "string" &&
    typeof input.note === "string" &&
    SOURCES.includes(input.source) &&
    input.title.length <= 200 &&
    input.note.length <= 2000 &&
    (input.projectId === undefined ||
      input.projectId === null ||
      typeof input.projectId === "string")
  );
}

/**
 * The project the time is for, if the person may log time to it: an active
 * project they are on the team of or manage. null = internal work.
 */
async function checkProject(
  employeeId: string,
  projectId: string | null | undefined,
): Promise<{ ok: true; projectId: string | null } | { ok: false }> {
  if (!projectId) return { ok: true, projectId: null };
  const projects = await loadLoggableProjects(employeeId);
  return projects.some((project) => project.id === projectId)
    ? { ok: true, projectId }
    : { ok: false };
}

/** Adds one entry to the signed-in person's timesheet for that week. */
export async function addTimeEntry(
  input: NewEntryInput,
): Promise<ActionResult> {
  const employee = await requireEmployee();

  // 1. The right kind of values, in the right format
  if (!isWellFormed(input)) return INVALID;
  // Time from a Jira issue must name a real-looking issue key
  if (input.source === "JIRA" && !isJiraIssueKey(input.issueKey)) {
    return INVALID;
  }
  const weekStart = mondayOf(input.date);
  if (!weekDates(weekStart).includes(input.date)) {
    return { ok: false, error: "Time can only be added Monday to Friday." };
  }

  // 2. The same rules the form checks: not in the future, not in the break,
  //    has a title, has a note if it came from a connected tool
  const { today } = localDateTime(TIME_ZONE, new Date());
  const problem = checkNewEntry(input, today);
  if (problem) return { ok: false, error: problem };
  const project = await checkProject(employee.id, input.projectId);
  if (!project.ok) {
    return { ok: false, error: "Choose one of your projects, or Internal work." };
  }

  // 3. This week's timesheet, made the first time time is added to it
  const timesheet = await prisma.timesheet.upsert({
    where: {
      employeeId_weekStart: {
        employeeId: employee.id,
        weekStart: toDbDate(weekStart),
      },
    },
    update: {},
    create: { employeeId: employee.id, weekStart: toDbDate(weekStart) },
  });
  if (!isWeekEditable(timesheet.status)) {
    return {
      ok: false,
      error: "This week has been submitted, so its time can't be changed.",
    };
  }

  try {
    await prisma.timesheetEntry.create({
      data: {
        timesheetId: timesheet.id,
        projectId: project.projectId,
        date: toDbDate(input.date),
        startTime: input.start,
        endTime: input.end,
        hours: durationHours(input.start, input.end),
        title: input.title.trim(),
        description: input.note.trim(),
        source: input.source,
        // Which Jira issue it was, so it can be traced back
        sourceRef:
          input.source === "JIRA" && input.issueKey
            ? jiraSourceRef(input.issueKey, input.date, input.start)
            : null,
      },
    });
  } catch (error) {
    // The same Jira issue at the same day and start time is already there
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        ok: false,
        error: "This Jira issue is already in your time report at that time.",
      };
    }
    throw error;
  }

  // Re-run the page on the server so the calendar shows the saved entry
  refresh();
  return { ok: true };
}

/**
 * Sends the signed-in person's timesheet for a week for approval, once.
 * The reviewers are worked out from the projects the time was logged to.
 */
export async function submitTimesheet(
  weekStart: string,
): Promise<ActionResult> {
  const employee = await requireEmployee();

  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    return INVALID;
  }
  const result = await submitForApproval(prisma, employee.id, weekStart);
  if (!result.ok) return result;

  refresh();
  return { ok: true };
}

/**
 * Changes an entry a reviewer sent back. Only sent-back entries can be
 * changed while the week is in review; the server checks that again.
 */
export async function correctEntry(
  entryId: string,
  input: NewEntryInput,
): Promise<ActionResult> {
  const employee = await requireEmployee();
  if (typeof entryId !== "string" || !isWellFormed(input)) return INVALID;

  const entry = await prisma.timesheetEntry.findUnique({
    where: { id: entryId },
    select: { timesheet: { select: { employeeId: true, weekStart: true } } },
  });
  if (!entry || entry.timesheet.employeeId !== employee.id) return INVALID;
  const weekStart = entry.timesheet.weekStart.toISOString().slice(0, 10);
  if (!weekDates(weekStart).includes(input.date)) {
    return { ok: false, error: "Pick a day from Monday to Friday of this week." };
  }
  const { today } = localDateTime(TIME_ZONE, new Date());
  const problem = checkNewEntry(input, today);
  if (problem) return { ok: false, error: problem };
  const project = await checkProject(employee.id, input.projectId);
  if (!project.ok) {
    return { ok: false, error: "Choose one of your projects, or Internal work." };
  }

  const result = await correctReturnedEntry(prisma, employee.id, entryId, {
    date: input.date,
    start: input.start,
    end: input.end,
    title: input.title,
    note: input.note,
    projectId: project.projectId,
  });
  if (!result.ok) return result;
  refresh();
  return { ok: true };
}

/** Removes an entry a reviewer sent back (e.g. time logged by mistake) */
export async function removeEntry(entryId: string): Promise<ActionResult> {
  const employee = await requireEmployee();
  if (typeof entryId !== "string") return INVALID;
  const result = await removeReturnedEntry(prisma, employee.id, entryId);
  if (!result.ok) return result;
  refresh();
  return { ok: true };
}

/** Sends the corrected week back to the reviewers whose part changed */
export async function resubmitTimesheet(
  timesheetId: string,
  submissionVersion: number,
  message: string,
): Promise<ActionResult> {
  const employee = await requireEmployee();
  if (
    typeof timesheetId !== "string" ||
    !Number.isInteger(submissionVersion) ||
    typeof message !== "string" ||
    message.length > 2000
  ) {
    return INVALID;
  }
  const result = await resubmitCorrections(
    prisma,
    employee.id,
    timesheetId,
    submissionVersion,
    message,
  );
  if (!result.ok) return result;
  refresh();
  return { ok: true };
}

/** Works out the reviewers again, e.g. after a missing reviewer was set */
export async function recheckRouting(
  timesheetId: string,
): Promise<ActionResult & { issues?: string[] }> {
  const employee = await requireEmployee();
  if (typeof timesheetId !== "string") return INVALID;
  const result = await rerouteTimesheet(prisma, employee, timesheetId);
  if (!result.ok) return result;
  refresh();
  return { ok: true, issues: result.issues };
}
