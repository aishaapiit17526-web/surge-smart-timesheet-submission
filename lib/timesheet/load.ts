import { prisma } from "@/lib/prisma";
import {
  TIME_ZONE,
  hasTimesheetApprover,
  localDateTime,
  weekStatusText,
  type TimeEntry,
  type TimesheetWeek,
} from "./week";

/** How many weeks My timesheet shows: this week and the ones before it */
const WEEKS_TO_SHOW = 8;

/** A @db.Date column comes back as midnight UTC: Date -> "2026-12-14" */
function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** A timestamp -> the date it was in Sri Lanka, e.g. a 23:30 submit stays on its day */
function toLocalDate(date: Date | null): string | null {
  return date ? localDateTime(TIME_ZONE, date).today : null;
}

/**
 * Loads one employee's timesheets, newest first, in the shape the My
 * timesheet screen uses. This week always comes first: if nothing has been
 * logged yet there is no row in the database, so an empty draft is added.
 * Also says whether anyone approves this person's timesheets.
 * Server only: it talks to the database.
 */
export async function loadTimesheetWeeks(
  employeeId: string,
  currentWeekStart: string,
): Promise<{ weeks: TimesheetWeek[]; hasApprover: boolean }> {
  const employee = await prisma.employeeProfile.findUniqueOrThrow({
    where: { id: employeeId },
    select: { department: { select: { headId: true } } },
  });
  const hasApprover = hasTimesheetApprover(
    employeeId,
    employee.department.headId,
  );

  const timesheets = await prisma.timesheet.findMany({
    where: {
      employeeId,
      weekStart: { lte: new Date(`${currentWeekStart}T00:00:00Z`) },
    },
    orderBy: { weekStart: "desc" },
    take: WEEKS_TO_SHOW,
    include: {
      entries: { orderBy: [{ date: "asc" }, { startTime: "asc" }] },
      decidedBy: { select: { fullName: true } },
    },
  });

  const weeks: TimesheetWeek[] = timesheets.map((timesheet) => {
    const weekStart = toDateString(timesheet.weekStart);

    const entries: TimeEntry[] = [];
    for (const entry of timesheet.entries) {
      // The calendar needs a start and end time. Entries without them (for
      // example hours imported from another tool later) aren't shown yet.
      if (!entry.startTime || !entry.endTime) continue;
      entries.push({
        id: entry.id,
        date: toDateString(entry.date),
        start: entry.startTime,
        end: entry.endTime,
        title: entry.title,
        note: entry.description,
        source: entry.source,
      });
    }

    return {
      weekStart,
      status: timesheet.status,
      ...weekStatusText({
        status: timesheet.status,
        isCurrentWeek: weekStart === currentWeekStart,
        hasApprover,
        submittedOn: toLocalDate(timesheet.submittedAt),
        decidedBy: timesheet.decidedBy?.fullName ?? null,
        decidedOn: toLocalDate(timesheet.decidedAt),
        comment: timesheet.comment,
      }),
      entries,
      // Outlook and Teams meetings come with the Outlook connector later
      meetings: [],
    };
  });

  if (weeks[0]?.weekStart !== currentWeekStart) {
    weeks.unshift({
      weekStart: currentWeekStart,
      status: "DRAFT",
      ...weekStatusText({
        status: "DRAFT",
        isCurrentWeek: true,
        hasApprover,
        submittedOn: null,
        decidedBy: null,
        decidedOn: null,
        comment: null,
      }),
      entries: [],
      meetings: [],
    });
  }

  return { weeks, hasApprover };
}
