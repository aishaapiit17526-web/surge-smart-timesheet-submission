import { prisma } from "@/lib/prisma";
import { loadWeekApprovals } from "@/server/timesheet-approvals/queries";
import {
  TIME_ZONE,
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
 * Submitted weeks carry their review progress (server/timesheet-approvals).
 * Server only: it talks to the database.
 */
export async function loadTimesheetWeeks(
  employeeId: string,
  currentWeekStart: string,
): Promise<{ weeks: TimesheetWeek[]; hasApprover: boolean }> {
  // Every submitted week is routed to reviewers (or shows why it can't be),
  // so everyone submits "for approval"
  const hasApprover = true;

  const timesheets = await prisma.timesheet.findMany({
    where: {
      employeeId,
      weekStart: { lte: new Date(`${currentWeekStart}T00:00:00Z`) },
    },
    orderBy: { weekStart: "desc" },
    take: WEEKS_TO_SHOW,
    include: {
      entries: {
        orderBy: [{ date: "asc" }, { startTime: "asc" }],
        include: { project: { select: { name: true } } },
      },
      decidedBy: { select: { fullName: true } },
    },
  });
  const approvals = await loadWeekApprovals(
    employeeId,
    timesheets.filter((t) => t.status !== "DRAFT").map((t) => t.id),
  );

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
        projectId: entry.projectId,
        projectName: entry.project?.name ?? null,
      });
    }

    const approval = approvals.get(timesheet.id) ?? null;
    const text = weekStatusText({
      status: timesheet.status,
      isCurrentWeek: weekStart === currentWeekStart,
      hasApprover,
      submittedOn: toLocalDate(timesheet.submittedAt),
      decidedBy: timesheet.decidedBy?.fullName ?? null,
      decidedOn: toLocalDate(timesheet.decidedAt),
      comment: timesheet.comment,
    });
    return {
      weekStart,
      status: timesheet.status,
      ...text,
      // While in review, the chip says where it is, e.g. "Partially approved"
      statusLabel:
        approval && timesheet.status === "SUBMITTED"
          ? approval.label
          : text.statusLabel,
      entries,
      // Outlook and Teams meetings come with the Outlook connector later
      meetings: [],
      approval,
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
      approval: null,
    });
  }

  return { weeks, hasApprover };
}

/**
 * Projects a person can log time to: active projects they are on the team
 * of, or manage. Anything else is internal (non-project) work.
 */
export async function loadLoggableProjects(
  employeeId: string,
): Promise<{ id: string; name: string }[]> {
  return prisma.project.findMany({
    where: {
      isActive: true,
      OR: [{ managerId: employeeId }, { assignments: { some: { employeeId } } }],
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
