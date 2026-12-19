"use server";

import { refresh } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { isJiraIssueKey, jiraSourceRef } from "@/lib/connectors/jira-shared";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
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

/** Adds one entry to the signed-in person's timesheet for that week. */
export async function addTimeEntry(
  input: NewEntryInput,
): Promise<ActionResult> {
  const employee = await requireEmployee();

  // 1. The right kind of values, in the right format
  if (
    !isValidDate(input?.date) ||
    !isValidTime(input.start) ||
    !isValidTime(input.end) ||
    typeof input.title !== "string" ||
    typeof input.note !== "string" ||
    !SOURCES.includes(input.source) ||
    input.title.length > 200 ||
    input.note.length > 2000
  ) {
    return INVALID;
  }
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

/** Sends the signed-in person's timesheet for a week for approval. */
export async function submitTimesheet(
  weekStart: string,
): Promise<ActionResult> {
  const employee = await requireEmployee();

  if (!isValidDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    return INVALID;
  }

  const timesheet = await prisma.timesheet.findUnique({
    where: {
      employeeId_weekStart: {
        employeeId: employee.id,
        weekStart: toDbDate(weekStart),
      },
    },
    include: { _count: { select: { entries: true } } },
  });
  if (!timesheet || timesheet._count.entries === 0) {
    return { ok: false, error: "Add some time before submitting this week." };
  }
  if (!isWeekEditable(timesheet.status)) {
    return { ok: false, error: "This week has already been submitted." };
  }

  // Both or neither: the status change and the record of who did it
  await prisma.$transaction([
    prisma.timesheet.update({
      where: { id: timesheet.id },
      data: { status: "SUBMITTED", submittedAt: new Date() },
    }),
    prisma.auditLog.create({
      data: {
        actorId: employee.id,
        action: "TIMESHEET_SUBMITTED",
        entityType: "Timesheet",
        entityId: timesheet.id,
      },
    }),
  ]);

  refresh();
  return { ok: true };
}
