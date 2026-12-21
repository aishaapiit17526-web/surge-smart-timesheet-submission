"use server";

import { refresh } from "next/cache";
import { Prisma } from "@/generated/prisma/client";
import { isJiraIssueKey, jiraSourceRef } from "@/lib/connectors/jira-shared";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { keepCalendarLinks } from "@/lib/timesheet/calendar-links";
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
import { loadCommitSuggestions } from "@/lib/connectors/github";
import type { CommitSuggestionsResult } from "@/lib/connectors/github-shared";
import {
  categoryLabel,
  checkCell,
  isInternalCategory,
  notesSummary,
  roundHours,
  type CellNote,
  type InternalCategory,
  type RowRef,
} from "@/lib/timesheet/grid";
import {
  correctReturnedCell,
  correctReturnedEntry,
  recallTimesheet,
  removeReturnedEntry,
  rerouteTimesheet,
  resubmitCorrections,
  submitForApproval,
} from "@/server/timesheet-approvals/workflow";
import {
  addCalendarTime as addCalendarTimeFor,
  removeCalendarTime as removeCalendarTimeFor,
} from "@/server/timesheet/calendar-time";
import {
  addWeekTask as addWeekTaskFor,
  copyWeek as copyWeekFor,
  type CopyWeekInput,
} from "@/server/timesheet/copy-week";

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
 * Takes the signed-in person's submitted week back, so it can be changed and
 * submitted again. Refused once a reviewer has acted on it.
 */
export async function recallWeek(
  timesheetId: string,
  submissionVersion: number,
): Promise<ActionResult> {
  const employee = await requireEmployee();
  if (typeof timesheetId !== "string" || !Number.isInteger(submissionVersion)) {
    return INVALID;
  }
  const result = await recallTimesheet(
    prisma,
    employee.id,
    timesheetId,
    submissionVersion,
  );
  // Also when it was refused: the week changed, so Recall must disappear
  refresh();
  return result.ok ? { ok: true } : result;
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

// ---------------------------------------------------------------------------
// Timesheet grid: hours per task per day
// ---------------------------------------------------------------------------

export interface SaveCellInput {
  /** The Monday of the week the cell is in */
  weekStart: string;
  date: string;
  row: RowRef;
  /** 0 clears the cell */
  hours: number;
  notes: CellNote[];
}

function isCellNoteList(value: unknown): value is CellNote[] {
  return (
    Array.isArray(value) &&
    value.every(
      (note) =>
        typeof note === "object" &&
        note !== null &&
        typeof note.hours === "number" &&
        typeof note.text === "string" &&
        (note.commitmentId === undefined ||
          note.commitmentId === null ||
          typeof note.commitmentId === "string"),
    )
  );
}

/**
 * Saves one cell of the grid: the hours for one task (or internal category)
 * on one day, with optional notes on parts of the hours. 0 hours removes it.
 * A day can never go over 12 hours in total.
 */
export async function saveCell(input: SaveCellInput): Promise<ActionResult> {
  const employee = await requireEmployee();

  // 1. The right kind of values, in the right format
  if (
    typeof input !== "object" ||
    input === null ||
    !isValidDate(input.weekStart) ||
    mondayOf(input.weekStart) !== input.weekStart ||
    !isValidDate(input.date) ||
    typeof input.hours !== "number" ||
    !isCellNoteList(input.notes) ||
    typeof input.row !== "object" ||
    input.row === null
  ) {
    return INVALID;
  }
  if (!weekDates(input.weekStart).includes(input.date)) {
    return { ok: false, error: "Time can only be added Monday to Friday." };
  }
  const { today } = localDateTime(TIME_ZONE, new Date());
  if (input.date > today) {
    return { ok: false, error: "You can only add time to today or an earlier day." };
  }
  const hours = roundHours(input.hours);
  const notes = input.notes.map((note) => ({
    hours: roundHours(note.hours),
    text: note.text.trim(),
    commitmentId: note.commitmentId ?? null,
  }));

  // 2. Which row: a task on one of the person's projects, or a category
  let row:
    | { taskId: string; category: null; projectId: string; title: string; source: EntrySource }
    | { taskId: null; category: InternalCategory; projectId: null; title: string; source: EntrySource };
  if (typeof input.row.taskId === "string") {
    const task = await prisma.projectTask.findUnique({
      where: { id: input.row.taskId },
      select: { id: true, key: true, title: true, source: true, projectId: true, isActive: true },
    });
    const projects = await loadLoggableProjects(employee.id);
    if (!task || !projects.some((project) => project.id === task.projectId)) {
      return { ok: false, error: "This task isn't on one of your projects." };
    }
    if (!task.isActive && hours > 0) {
      return { ok: false, error: "This task is closed, so it can't take new hours." };
    }
    row = {
      taskId: task.id,
      category: null,
      projectId: task.projectId,
      title: task.key ? `${task.key} ${task.title}` : task.title,
      source: task.source === "JIRA" ? "JIRA" : "MANUAL",
    };
  } else if (isInternalCategory(input.row.category)) {
    row = {
      taskId: null,
      category: input.row.category,
      projectId: null,
      title: categoryLabel(input.row.category),
      source: "MANUAL",
    };
  } else {
    return INVALID;
  }

  // 3. The week and what is already on that day
  const timesheet = await prisma.timesheet.findUnique({
    where: {
      employeeId_weekStart: {
        employeeId: employee.id,
        weekStart: toDbDate(input.weekStart),
      },
    },
    include: {
      entries: {
        where: { date: toDbDate(input.date) },
        select: {
          id: true,
          taskId: true,
          category: true,
          hours: true,
          startTime: true,
          endTime: true,
        },
      },
    },
  });
  const sameDay = timesheet?.entries ?? [];
  const existing = sameDay.find((entry) =>
    row.taskId ? entry.taskId === row.taskId : entry.category === row.category,
  );
  const otherHours = sameDay
    .filter((entry) => entry.id !== existing?.id)
    .reduce((sum, entry) => {
      if (entry.hours !== null) return sum + Number(entry.hours);
      return entry.startTime && entry.endTime
        ? sum + durationHours(entry.startTime, entry.endTime)
        : sum;
    }, 0);

  // 4. The grid rules: 15-minute steps, at most 12 hours a day, notes fit
  const problem = checkCell({ hours, notes }, otherHours);
  if (problem) return { ok: false, error: problem };
  const description = notesSummary(notes);

  // 5a. In review: only cells a reviewer sent back can change
  if (timesheet && timesheet.status === "SUBMITTED") {
    if (!existing) {
      return {
        ok: false,
        error: "This week is in review. Only the days a reviewer sent back can be changed.",
      };
    }
    const result = await correctReturnedCell(prisma, employee.id, existing.id, {
      hours,
      notes,
      description,
    });
    if (!result.ok) return result;
    refresh();
    return { ok: true };
  }

  // 5b. A draft, or a week sent back as a whole
  if (timesheet && !isWeekEditable(timesheet.status)) {
    return {
      ok: false,
      error: "This week has been approved, so its time can't be changed.",
    };
  }

  if (hours === 0) {
    if (existing) {
      await prisma.timesheetEntry.delete({ where: { id: existing.id } });
    }
    refresh();
    return { ok: true };
  }

  const sheet =
    timesheet ??
    (await prisma.timesheet.upsert({
      where: {
        employeeId_weekStart: {
          employeeId: employee.id,
          weekStart: toDbDate(input.weekStart),
        },
      },
      update: {},
      create: { employeeId: employee.id, weekStart: toDbDate(input.weekStart) },
    }));

  // Notes from the calendar keep their link; the browser can't make new ones
  const toRows = (saved: { commitmentId: string | null; scheduleVersion: number | null }[]) =>
    keepCalendarLinks(notes, saved).map((note, position) => ({
      hours: note.hours,
      text: note.text,
      position,
      commitmentId: note.commitmentId,
      scheduleVersion: note.scheduleVersion,
    }));
  try {
    await prisma.$transaction(async (tx) => {
      if (existing) {
        const saved = await tx.timesheetEntryNote.findMany({
          where: { entryId: existing.id },
          select: { commitmentId: true, scheduleVersion: true },
        });
        const noteRows = toRows(saved);
        await tx.timesheetEntryNote.deleteMany({ where: { entryId: existing.id } });
        await tx.timesheetEntry.update({
          where: { id: existing.id },
          data: {
            hours,
            title: row.title,
            description,
            notes: { create: noteRows },
          },
        });
      } else {
        const noteRows = toRows([]);
        await tx.timesheetEntry.create({
          data: {
            timesheetId: sheet.id,
            projectId: row.projectId,
            taskId: row.taskId,
            category: row.category,
            date: toDbDate(input.date),
            hours,
            title: row.title,
            description,
            source: row.source,
            notes: { create: noteRows },
          },
        });
      }
    });
  } catch (error) {
    // Saved twice at once (e.g. a double click): the other save won
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return {
        ok: false,
        error: "This day was just saved somewhere else. Reload the page and try again.",
      };
    }
    throw error;
  }

  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Filling in a week: tasks and hours from an earlier week, and added tasks
// (server/timesheet/copy-week.ts)
// ---------------------------------------------------------------------------

/** Copies the chosen tasks and hours from the latest earlier week */
export async function copyWeek(input: CopyWeekInput): Promise<ActionResult> {
  const employee = await requireEmployee();
  const result = await copyWeekFor(employee.id, input);
  if (result.ok) refresh();
  return result;
}

/** Adds one of the person's project tasks to a week as a row */
export async function addWeekTask(input: {
  weekStart: string;
  taskId: string;
}): Promise<ActionResult> {
  const employee = await requireEmployee();
  const result = await addWeekTaskFor(employee.id, input);
  if (result.ok) refresh();
  return result;
}

// ---------------------------------------------------------------------------
// Calendar time: meetings from the person's own calendar, added on request
// (server/timesheet/calendar-time.ts)
// ---------------------------------------------------------------------------

/** Adds the chosen meetings from the person's calendar to that week */
export async function addCalendarTime(input: {
  weekStart: string;
  commitmentIds: string[];
}): Promise<ActionResult> {
  const employee = await requireEmployee();
  const result = await addCalendarTimeFor(employee, input);
  if (result.ok) refresh();
  return result;
}

/** Takes one meeting's time back off the person's timesheet */
export async function removeCalendarTime(input: {
  weekStart: string;
  commitmentId: string;
}): Promise<ActionResult> {
  const employee = await requireEmployee();
  const result = await removeCalendarTimeFor(employee, input);
  if (result.ok) refresh();
  return result;
}

/**
 * GitHub commits to suggest as notes for one grid cell: the signed-in
 * person's own commits on that day that mention the task's Jira key.
 */
export async function getCommitSuggestions(input: {
  taskId: string;
  date: string;
}): Promise<CommitSuggestionsResult> {
  const employee = await requireEmployee();
  if (
    typeof input !== "object" ||
    input === null ||
    typeof input.taskId !== "string" ||
    input.taskId.length > 64 ||
    !isValidDate(input.date)
  ) {
    return { status: "none" };
  }
  return loadCommitSuggestions(employee.id, input.taskId, input.date);
}
