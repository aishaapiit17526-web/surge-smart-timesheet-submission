/*
 * Filling in a week of My timesheet on request: "Copy last week" and
 * "+ Add a task" (the Server Actions in app/(app)/timesheet/actions.ts call
 * these with the signed-in person). Server only.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { planCopy } from "@/lib/timesheet/copy-week";
import {
  MAX_DAY_HOURS,
  categoryLabel,
  notesSummary,
  roundHours,
} from "@/lib/timesheet/grid";
import { loadLoggableProjects } from "@/lib/timesheet/load";
import { loadTimesheetGrid } from "@/lib/timesheet/load-grid";
import {
  TIME_ZONE,
  isValidDate,
  isWeekEditable,
  localDateTime,
  mondayOf,
  type TimesheetStatus,
} from "@/lib/timesheet/week";
import {
  STALE,
  entryHours,
  lockTimesheet,
} from "@/server/timesheet-approvals/workflow";

export type CopyWeekResult = { ok: true } | { ok: false; error: string };

export interface CopyWeekInput {
  /** The Monday of the week to fill in */
  weekStart: string;
  /** The tasks to add as rows */
  taskIds: string[];
  hours: boolean;
  /** What the preview showed: how many cells, and their hours together */
  cells: number;
  totalHours: number;
}

const INVALID: CopyWeekResult = {
  ok: false,
  error:
    "Something in this request isn't valid. Please reload the page and try again.",
};

/** Most tasks one copy can add */
export const MAX_COPIED_TASKS = 200;

class CopyWeekError extends Error {}

/** "2026-12-14" -> the Date Prisma expects for a @db.Date column */
function toDbDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function isMonday(value: unknown): value is string {
  return isValidDate(value) && mondayOf(value) === value;
}

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;

function lockedMessage(status: TimesheetStatus): string {
  return status === "APPROVED"
    ? "This week has been approved, so its time can't be changed."
    : "This week has been submitted, so its time can't be changed.";
}

/**
 * Makes the week's timesheet if there is none yet, then runs `save` on it.
 * Refused when the week can't be changed. All of it is saved, or nothing.
 */
async function changeWeek(
  employeeId: string,
  weekStart: string,
  save: (tx: Prisma.TransactionClient, timesheetId: string) => Promise<void>,
): Promise<CopyWeekResult> {
  try {
    await prisma.$transaction(async (tx) => {
      const key = { employeeId, weekStart: toDbDate(weekStart) };
      const sheet = await tx.timesheet.upsert({
        where: { employeeId_weekStart: key },
        update: {},
        create: key,
        select: { id: true },
      });
      await lockTimesheet(tx, sheet.id);
      const { status } = await tx.timesheet.findUniqueOrThrow({
        where: { id: sheet.id },
        select: { status: true },
      });
      if (!isWeekEditable(status))
        throw new CopyWeekError(lockedMessage(status));
      await save(tx, sheet.id);
    });
  } catch (error) {
    if (error instanceof CopyWeekError)
      return { ok: false, error: error.message };
    // One of the cells was just filled somewhere else, e.g. in another tab
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { ok: false, error: STALE };
    }
    throw error;
  }
  return { ok: true };
}

/**
 * Copies tasks, hours or both from the person's latest earlier week. What
 * is copied is worked out again here (lib/timesheet/copy-week.ts). If that
 * isn't what the person saw in the preview, nothing is saved.
 */
export async function copyWeek(
  employeeId: string,
  input: CopyWeekInput,
  now: Date = new Date(),
): Promise<CopyWeekResult> {
  // 1. The right kind of values, in the right format
  if (
    typeof input !== "object" ||
    input === null ||
    !isMonday(input.weekStart) ||
    !Array.isArray(input.taskIds) ||
    input.taskIds.length > MAX_COPIED_TASKS ||
    !input.taskIds.every(isId) ||
    new Set(input.taskIds).size !== input.taskIds.length ||
    typeof input.hours !== "boolean" ||
    !Number.isInteger(input.cells) ||
    !Number.isFinite(input.totalHours) ||
    (input.taskIds.length === 0 && input.cells === 0)
  ) {
    return INVALID;
  }

  // 2. The same plan as the preview, from what is saved now
  const { today } = localDateTime(TIME_ZONE, now);
  const { weeks, taskOptions } = await loadTimesheetGrid(
    employeeId,
    mondayOf(today),
  );
  const week = weeks.find((item) => item.weekStart === input.weekStart);
  if (!week || week.mode === "upcoming") return INVALID;
  if (week.mode !== "edit") {
    return {
      ok: false,
      error: lockedMessage(week.chip === "Approved" ? "APPROVED" : "SUBMITTED"),
    };
  }
  const plan = planCopy(week, weeks, taskOptions, today, input);
  if (
    !plan ||
    plan.tasks.length !== input.taskIds.length ||
    plan.cells.length !== input.cells ||
    plan.totalHours !== roundHours(input.totalHours)
  ) {
    return { ok: false, error: STALE };
  }

  // 3. Save it, with the same fields as a cell filled in by hand
  return changeWeek(employeeId, input.weekStart, async (tx, timesheetId) => {
    await tx.timesheetTask.createMany({
      data: plan.tasks.map((task) => ({ timesheetId, taskId: task.taskId })),
      skipDuplicates: true,
    });

    // The days may have been filled since step 2
    const saved = await tx.timesheetEntry.findMany({
      where: {
        timesheetId,
        date: {
          in: [...new Set(plan.cells.map((cell) => cell.date))].map(toDbDate),
        },
      },
      select: { date: true, hours: true, startTime: true, endTime: true },
    });
    const dayHours = new Map<string, number>();
    for (const { date, hours } of [
      ...saved.map((entry) => ({
        date: entry.date.toISOString().slice(0, 10),
        hours: entryHours(entry),
      })),
      ...plan.cells,
    ]) {
      dayHours.set(date, roundHours((dayHours.get(date) ?? 0) + hours));
    }
    if ([...dayHours.values()].some((hours) => hours > MAX_DAY_HOURS)) {
      throw new CopyWeekError(STALE);
    }

    const taskIds = plan.cells.flatMap((cell) => cell.ref.taskId ?? []);
    const tasks = new Map(
      (
        await tx.projectTask.findMany({
          where: { id: { in: taskIds }, isActive: true },
          select: {
            id: true,
            key: true,
            title: true,
            source: true,
            projectId: true,
          },
        })
      ).map((task) => [task.id, task]),
    );
    await tx.timesheetEntry.createMany({
      data: plan.cells.map((cell) => {
        const entry = {
          timesheetId,
          date: toDbDate(cell.date),
          hours: cell.hours,
          description: notesSummary([]),
        };
        if (cell.ref.category) {
          return {
            ...entry,
            category: cell.ref.category,
            title: categoryLabel(cell.ref.category),
            source: "MANUAL" as const,
          };
        }
        const task = tasks.get(cell.ref.taskId!);
        if (!task) throw new CopyWeekError(STALE);
        return {
          ...entry,
          taskId: task.id,
          projectId: task.projectId,
          title: task.key ? `${task.key} ${task.title}` : task.title,
          source:
            task.source === "JIRA" ? ("JIRA" as const) : ("MANUAL" as const),
        };
      }),
    });
  });
}

/** Adds an existing task as a row on the week, so it stays without hours */
export async function addWeekTask(
  employeeId: string,
  input: { weekStart: string; taskId: string },
  now: Date = new Date(),
): Promise<CopyWeekResult> {
  if (
    typeof input !== "object" ||
    input === null ||
    !isMonday(input.weekStart) ||
    !isId(input.taskId)
  ) {
    return INVALID;
  }
  const { today } = localDateTime(TIME_ZONE, now);
  if (input.weekStart > today) return INVALID;

  const [task, projects] = await Promise.all([
    prisma.projectTask.findUnique({
      where: { id: input.taskId },
      select: { projectId: true, isActive: true },
    }),
    loadLoggableProjects(employeeId),
  ]);
  if (!task || !projects.some((project) => project.id === task.projectId)) {
    return { ok: false, error: "This task isn't on one of your projects." };
  }
  if (!task.isActive) {
    return {
      ok: false,
      error: "This task is closed, so it can't take new hours.",
    };
  }
  return changeWeek(employeeId, input.weekStart, async (tx, timesheetId) => {
    await tx.timesheetTask.createMany({
      data: [{ timesheetId, taskId: input.taskId }],
      skipDuplicates: true,
    });
  });
}
