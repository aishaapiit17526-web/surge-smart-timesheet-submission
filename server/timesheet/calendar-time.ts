/*
 * Calendar time: meetings from the person's own calendar, added to their
 * timesheet on request (the Server Actions in app/(app)/timesheet/actions.ts
 * call these with the signed-in person). Server only.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  calendarNoteText,
  isAddable,
  type CalendarItem,
} from "@/lib/timesheet/calendar-suggestions";
import {
  MAX_DAY_HOURS,
  MAX_NOTES_PER_CELL,
  categoryLabel,
  notesSummary,
  roundHours,
  type InternalCategory,
} from "@/lib/timesheet/grid";
import { loadCalendarWeeks } from "@/lib/timesheet/load-calendar-week";
import { isValidDate, isWeekEditable, mondayOf, shortDate } from "@/lib/timesheet/week";
import { entryHours, lockTimesheet } from "@/server/timesheet-approvals/workflow";

export type CalendarTimeResult = { ok: true } | { ok: false; error: string };
type CalendarEmployee = Parameters<typeof loadCalendarWeeks>[0];

const INVALID: CalendarTimeResult = {
  ok: false,
  error: "Something in this request isn't valid. Please reload the page and try again.",
};

/** "2026-12-14" -> the Date Prisma expects for a @db.Date column */
function toDbDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** Most meetings one "Add to timesheet" can take */
export const MAX_CALENDAR_ITEMS = 50;

class CalendarTimeError extends Error {}

/**
 * Adds the chosen meetings from the person's calendar to their timesheet for
 * that week, each as a note linked to its meeting. What each one adds, and
 * to which row, is worked out again here from the calendar
 * (lib/timesheet/calendar-suggestions.ts): only the ids come from the
 * browser. All of them are added, or none.
 */
export async function addCalendarTime(
  employee: CalendarEmployee,
  input: { weekStart: string; commitmentIds: string[] },
  now: Date = new Date(),
): Promise<CalendarTimeResult> {

  // 1. The right kind of values, in the right format
  if (
    typeof input !== "object" ||
    input === null ||
    !isValidDate(input.weekStart) ||
    mondayOf(input.weekStart) !== input.weekStart ||
    !Array.isArray(input.commitmentIds) ||
    input.commitmentIds.length === 0 ||
    input.commitmentIds.length > MAX_CALENDAR_ITEMS ||
    !input.commitmentIds.every((id) => typeof id === "string" && id.length <= 100) ||
    new Set(input.commitmentIds).size !== input.commitmentIds.length
  ) {
    return INVALID;
  }

  // 2. What each meeting adds, from the person's own calendar
  const items = (await loadCalendarWeeks(employee, [input.weekStart], now))[input.weekStart];
  const chosen: CalendarItem[] = [];
  for (const id of input.commitmentIds) {
    const item = items.find((candidate) => candidate.id === id);
    if (!item) {
      return {
        ok: false,
        error: "One of these meetings isn't on your calendar for this week any more. Reload the page and try again.",
      };
    }
    if (!isAddable(item) || !item.target) {
      return { ok: false, error: `${item.title}: ${item.reason}` };
    }
    chosen.push(item);
  }

  // 3. The week: made the first time time is added to it
  const sheet = await prisma.timesheet.upsert({
    where: {
      employeeId_weekStart: {
        employeeId: employee.id,
        weekStart: toDbDate(input.weekStart),
      },
    },
    update: {},
    create: { employeeId: employee.id, weekStart: toDbDate(input.weekStart) },
  });

  try {
    await prisma.$transaction(async (tx) => {
      await lockTimesheet(tx, sheet.id);
      const timesheet = await tx.timesheet.findUniqueOrThrow({
        where: { id: sheet.id },
        select: { status: true },
      });
      if (!isWeekEditable(timesheet.status)) {
        throw new CalendarTimeError(
          timesheet.status === "APPROVED"
            ? "This week has been approved, so its time can't be changed."
            : "This week is in review, so calendar time can't be added to it.",
        );
      }

      // Not already on the timesheet (e.g. added in another tab)
      const already = await tx.timesheetEntryNote.findFirst({
        where: {
          commitmentId: { in: chosen.map((item) => item.id) },
          entry: { timesheet: { employeeId: employee.id } },
        },
        select: { commitment: { select: { title: true } } },
      });
      if (already) {
        throw new CalendarTimeError(
          `${already.commitment?.title ?? "A meeting"} is already on your timesheet. Reload the page to see it.`,
        );
      }

      // The rows: Meeting or Training, or the project's "Project meetings"
      // task, made the first time someone adds a meeting of that project
      const projectTasks = new Map<string, { id: string; title: string }>();
      for (const item of chosen) {
        const target = item.target!;
        if (target.kind !== "projectMeetings" || projectTasks.has(target.projectId)) continue;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar-task:" + target.projectId}))`;
        const task =
          (await tx.projectTask.findFirst({
            where: { projectId: target.projectId, source: "CALENDAR", isActive: true },
            select: { id: true, title: true },
            orderBy: { createdAt: "asc" },
          })) ??
          (await tx.projectTask.create({
            data: {
              projectId: target.projectId,
              title: "Project meetings",
              source: "CALENDAR",
              createdById: employee.id,
            },
            select: { id: true, title: true },
          }));
        projectTasks.set(target.projectId, task);
      }

      // One cell per day and row
      const cells = new Map<
        string,
        { date: string; taskId: string | null; category: InternalCategory | null; projectId: string | null; title: string; items: CalendarItem[] }
      >();
      for (const item of chosen) {
        const target = item.target!;
        const task = target.kind === "projectMeetings" ? projectTasks.get(target.projectId)! : null;
        const key = `${item.date}|${task ? `task:${task.id}` : `cat:${target.kind === "category" ? target.category : ""}`}`;
        let cell = cells.get(key);
        if (!cell) {
          cell = task
            ? { date: item.date, taskId: task.id, category: null, projectId: target.kind === "projectMeetings" ? target.projectId : null, title: task.title, items: [] }
            : {
                date: item.date,
                taskId: null,
                category: target.kind === "category" ? target.category : null,
                projectId: null,
                title: categoryLabel(target.kind === "category" ? target.category : "MEETING"),
                items: [],
              };
          cells.set(key, cell);
        }
        cell.items.push(item);
      }

      // A day can never go over 12 hours, across all its rows
      const dates = [...new Set(chosen.map((item) => item.date))];
      const dayEntries = await tx.timesheetEntry.findMany({
        where: { timesheetId: sheet.id, date: { in: dates.map(toDbDate) } },
        select: { date: true, hours: true, startTime: true, endTime: true },
      });
      for (const date of dates) {
        const before = dayEntries
          .filter((entry) => entry.date.toISOString().slice(0, 10) === date)
          .reduce((sum, entry) => sum + entryHours(entry), 0);
        const adding = chosen
          .filter((item) => item.date === date)
          .reduce((sum, item) => sum + item.hours, 0);
        if (roundHours(before + adding) > MAX_DAY_HOURS) {
          throw new CalendarTimeError(
            `${shortDate(date)} would go over ${MAX_DAY_HOURS} hours, the most a day can have. Unselect some of that day's meetings.`,
          );
        }
      }

      for (const cell of cells.values()) {
        const existing = await tx.timesheetEntry.findFirst({
          where: cell.taskId
            ? { timesheetId: sheet.id, date: toDbDate(cell.date), taskId: cell.taskId }
            : { timesheetId: sheet.id, date: toDbDate(cell.date), category: cell.category },
          include: { notes: { orderBy: { position: "asc" } } },
        });
        const oldNotes = existing?.notes ?? [];
        if (oldNotes.length + cell.items.length > MAX_NOTES_PER_CELL) {
          throw new CalendarTimeError(
            `${cell.title} on ${shortDate(cell.date)} would have more than ${MAX_NOTES_PER_CELL} notes. Add fewer meetings to it at once.`,
          );
        }
        const newNotes = cell.items.map((item, index) => ({
          hours: item.hours,
          text: calendarNoteText(item),
          position: oldNotes.length + index,
          commitmentId: item.id,
          scheduleVersion: item.scheduleVersion,
        }));
        const added = roundHours(cell.items.reduce((sum, item) => sum + item.hours, 0));
        const description = notesSummary([
          ...oldNotes.map((note) => ({ hours: Number(note.hours), text: note.text })),
          ...newNotes,
        ]);
        if (existing) {
          await tx.timesheetEntry.update({
            where: { id: existing.id },
            data: {
              hours: roundHours(entryHours(existing) + added),
              description,
              notes: { create: newNotes },
            },
          });
        } else {
          await tx.timesheetEntry.create({
            data: {
              timesheetId: sheet.id,
              projectId: cell.projectId,
              taskId: cell.taskId,
              category: cell.category,
              date: toDbDate(cell.date),
              hours: added,
              title: cell.title,
              description,
              source: "MANUAL",
              notes: { create: newNotes },
            },
          });
        }
      }
    });
  } catch (error) {
    if (error instanceof CalendarTimeError) return { ok: false, error: error.message };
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

  return { ok: true };
}

/**
 * Takes a meeting's hours back off the timesheet: its linked note goes, and
 * the cell loses that many hours (an empty cell is removed). Only while the
 * week can still be changed.
 */
export async function removeCalendarTime(
  employee: CalendarEmployee,
  input: { weekStart: string; commitmentId: string },
): Promise<CalendarTimeResult> {
  if (
    typeof input !== "object" ||
    input === null ||
    !isValidDate(input.weekStart) ||
    mondayOf(input.weekStart) !== input.weekStart ||
    typeof input.commitmentId !== "string" ||
    input.commitmentId.length > 100
  ) {
    return INVALID;
  }

  const sheet = await prisma.timesheet.findUnique({
    where: {
      employeeId_weekStart: {
        employeeId: employee.id,
        weekStart: toDbDate(input.weekStart),
      },
    },
    select: { id: true },
  });
  if (!sheet) return { ok: false, error: "This meeting isn't on your timesheet." };

  try {
    await prisma.$transaction(async (tx) => {
      await lockTimesheet(tx, sheet.id);
      const timesheet = await tx.timesheet.findUniqueOrThrow({
        where: { id: sheet.id },
        select: { status: true },
      });
      if (!isWeekEditable(timesheet.status)) {
        throw new CalendarTimeError(
          timesheet.status === "APPROVED"
            ? "This week has been approved, so its time can't be changed."
            : "This week is in review. Only the days a reviewer sent back can be changed.",
        );
      }
      const notes = await tx.timesheetEntryNote.findMany({
        where: { commitmentId: input.commitmentId, entry: { timesheetId: sheet.id } },
        select: { id: true, hours: true, entryId: true },
      });
      if (notes.length === 0) {
        throw new CalendarTimeError("This meeting isn't on your timesheet any more.");
      }
      for (const entryId of new Set(notes.map((note) => note.entryId))) {
        const entry = await tx.timesheetEntry.findUniqueOrThrow({
          where: { id: entryId },
          include: { notes: { orderBy: { position: "asc" } } },
        });
        const removing = notes.filter((note) => note.entryId === entryId);
        const left = roundHours(
          Math.max(0, entryHours(entry) - removing.reduce((sum, note) => sum + Number(note.hours), 0)),
        );
        if (left === 0) {
          await tx.timesheetEntry.delete({ where: { id: entryId } });
          continue;
        }
        const kept = entry.notes.filter((note) => !removing.some((r) => r.id === note.id));
        await tx.timesheetEntryNote.deleteMany({ where: { id: { in: removing.map((r) => r.id) } } });
        await tx.timesheetEntry.update({
          where: { id: entryId },
          data: {
            hours: left,
            description: notesSummary(kept.map((note) => ({ hours: Number(note.hours), text: note.text }))),
          },
        });
      }
    });
  } catch (error) {
    if (error instanceof CalendarTimeError) return { ok: false, error: error.message };
    throw error;
  }

  return { ok: true };
}
