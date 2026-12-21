/*
 * Saves one cell of a draft week on My timesheet (saveCell in
 * app/(app)/timesheet/actions.ts, which has checked the values and the row).
 * It takes the same lock as submitting and calendar auto-fill, so none of
 * them can overwrite the other. Server only.
 */
import type { EntrySource } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { keepCalendarLinks } from "@/lib/timesheet/calendar-links";
import {
  checkCell,
  notesSummary,
  roundHours,
  type InternalCategory,
} from "@/lib/timesheet/grid";
import { isWeekEditable } from "@/lib/timesheet/week";
import { entryHours } from "@/server/timesheet-approvals/workflow";
import { takeOffCellActivities } from "./calendar-off";
import { lockWeek } from "./lock-week";

export interface DraftCell {
  weekStart: string;
  date: string;
  row: {
    taskId: string | null;
    category: InternalCategory | null;
    projectId: string | null;
    title: string;
    source: EntrySource;
  };
  hours: number;
  notes: { hours: number; text: string; commitmentId: string | null }[];
}

class SaveCellError extends Error {}

const toDbDate = (date: string) => new Date(`${date}T00:00:00Z`);

export async function saveDraftCell(
  employeeId: string,
  { weekStart, date, row, hours, notes }: DraftCell,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await prisma.$transaction(async (tx) => {
      const { id: timesheetId, status } = await lockWeek(tx, employeeId, weekStart);
      if (!isWeekEditable(status)) {
        throw new SaveCellError(
          status === "APPROVED"
            ? "This week has been approved, so its time can't be changed."
            : "This week is in review. Only the days a reviewer sent back can be changed.",
        );
      }

      const sameDay = await tx.timesheetEntry.findMany({
        where: { timesheetId, date: toDbDate(date) },
        include: { notes: { select: { commitmentId: true, scheduleVersion: true } } },
      });
      const existing = sameDay.find((entry) =>
        row.taskId ? entry.taskId === row.taskId : entry.category === row.category,
      );
      const otherHours = sameDay
        .filter((entry) => entry.id !== existing?.id)
        .reduce((sum, entry) => sum + entryHours(entry), 0);
      const problem = checkCell({ hours, notes }, roundHours(otherHours));
      if (problem) throw new SaveCellError(problem);

      if (hours === 0) {
        if (!existing) return;
        await takeOffCellActivities(tx, existing.id, now);
        await tx.timesheetEntry.delete({ where: { id: existing.id } });
        await auditCalendarEdit(existing, 0);
        return;
      }

      // Notes from the calendar keep their link; the browser can't make new ones
      const noteRows = keepCalendarLinks(notes, existing?.notes ?? []).map((note, position) => ({
        hours: note.hours,
        text: note.text,
        position,
        commitmentId: note.commitmentId,
        scheduleVersion: note.scheduleVersion,
      }));
      const data = {
        hours,
        title: row.title,
        description: notesSummary(notes),
        notes: { create: noteRows },
      };
      if (!existing) {
        await tx.timesheetEntry.create({
          data: {
            ...data,
            timesheetId,
            projectId: row.projectId,
            taskId: row.taskId,
            category: row.category,
            date: toDbDate(date),
            source: row.source,
          },
        });
        return;
      }
      // Hours the calendar filled in belong to the person once they change
      // them, so auto-fill leaves them alone from then on. Typing the
      // calendar's own hours again hands them back.
      const changed = Number(existing.hours ?? 0) !== hours;
      await tx.timesheetEntryNote.deleteMany({ where: { entryId: existing.id } });
      await tx.timesheetEntry.update({
        where: { id: existing.id },
        data: {
          ...data,
          ...(existing.source === "CALENDAR" && changed
            ? { editedByUser: hours !== Number(existing.calendarHours ?? 0) }
            : {}),
        },
      });
      if (changed) await auditCalendarEdit(existing, hours);

      async function auditCalendarEdit(entry: (typeof sameDay)[number], after: number) {
        if (entry.source !== "CALENDAR") return;
        await tx.auditLog.create({
          data: {
            actorId: employeeId,
            action: "CALENDAR_TIME_EDITED",
            entityType: "Timesheet",
            entityId: timesheetId,
            details: {
              entryId: entry.id,
              before: Number(entry.hours ?? 0),
              after,
              calendar: Number(entry.calendarHours ?? 0),
            },
          },
        });
      }
    });
  } catch (error) {
    if (error instanceof SaveCellError) return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true };
}
