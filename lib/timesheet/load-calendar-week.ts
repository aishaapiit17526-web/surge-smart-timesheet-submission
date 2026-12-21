import type { SystemRole } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { colomboDayBounds } from "@/lib/calendar/time";
import { actorFor } from "@/server/calendar/core";
import { myCalendarProjectIds, stillOnMyCalendar } from "@/server/calendar/queries";
import {
  calendarWeek,
  type CalendarItem,
  type CalendarLink,
  type WeekCommitment,
} from "./calendar-suggestions";
import { categoryLabel } from "./grid";
import { loadLoggableProjects } from "./load";
import { addDays, weekDates } from "./week";

const toDateString = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The person's own calendar for each of the given weeks (Mon-Fri), with
 * what each commitment would add to their timesheet
 * (lib/timesheet/calendar-suggestions.ts). Only commitments they take part
 * in and can still see, the same as on their Calendar page. Server only.
 */
export async function loadCalendarWeeks(
  employee: {
    id: string;
    fullName: string;
    departmentId: string;
    isActive: boolean;
    systemRole: SystemRole;
  },
  weekStarts: string[],
  now: Date = new Date(),
): Promise<Record<string, CalendarItem[]>> {
  if (weekStarts.length === 0) return {};
  const sorted = [...weekStarts].sort();
  const from = colomboDayBounds(sorted[0]).start;
  const to = colomboDayBounds(addDays(sorted[sorted.length - 1], 4)).end;

  const [actor, rows, projects] = await Promise.all([
    actorFor(employee),
    prisma.commitmentParticipant.findMany({
      where: {
        employeeId: employee.id,
        removedAt: null,
        commitment: { status: "ACTIVE", startsAt: { lt: to }, endsAt: { gt: from } },
      },
      select: {
        status: true,
        isOrganiser: true,
        commitment: {
          select: {
            id: true,
            title: true,
            category: true,
            kind: true,
            startsAt: true,
            endsAt: true,
            allDay: true,
            reservesWholeDay: true,
            localDate: true,
            projectId: true,
            departmentId: true,
            createdById: true,
            scheduleVersion: true,
            project: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { commitment: { startsAt: "asc" } },
    }),
    loadLoggableProjects(employee.id),
  ]);

  const projectIds = myCalendarProjectIds(actor);
  const nowMs = now.getTime();
  const commitments: WeekCommitment[] = rows
    .filter(({ commitment: c }) => stillOnMyCalendar(actor, c, projectIds, nowMs))
    .map(({ commitment: c, status, isOrganiser }) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      kind: c.kind,
      start: c.startsAt,
      end: c.endsAt,
      allDay: c.allDay,
      reservesWholeDay: c.reservesWholeDay,
      localDate: toDateString(c.localDate),
      projectId: c.projectId,
      scopeName: c.project?.name ?? c.department?.name ?? null,
      scheduleVersion: c.scheduleVersion,
      myStatus: status,
      isOrganiser,
    }));

  const [notes, calendarTasks] = await Promise.all([
    commitments.length === 0
      ? []
      : prisma.timesheetEntryNote.findMany({
          where: {
            commitmentId: { in: commitments.map((c) => c.id) },
            entry: { timesheet: { employeeId: employee.id } },
          },
          select: {
            commitmentId: true,
            scheduleVersion: true,
            hours: true,
            entry: {
              select: { date: true, category: true, task: { select: { title: true } } },
            },
          },
        }),
    prisma.projectTask.findMany({
      where: {
        projectId: { in: projects.map((p) => p.id) },
        source: "CALENDAR",
        isActive: true,
      },
      select: { id: true, projectId: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const links: CalendarLink[] = notes.map((note) => ({
    commitmentId: note.commitmentId!,
    scheduleVersion: note.scheduleVersion,
    hours: Number(note.hours),
    date: toDateString(note.entry.date),
    rowLabel: note.entry.task
      ? note.entry.task.title
      : note.entry.category
        ? categoryLabel(note.entry.category)
        : "your timesheet",
  }));
  const tasks = new Map<string, string>();
  for (const task of calendarTasks) {
    if (!tasks.has(task.projectId)) tasks.set(task.projectId, task.id);
  }

  const result: Record<string, CalendarItem[]> = {};
  for (const weekStart of weekStarts) {
    result[weekStart] = calendarWeek({
      weekDates: weekDates(weekStart),
      commitments,
      links,
      projects: new Map(projects.map((p) => [p.id, p.name])),
      calendarTasks: tasks,
      now,
    });
  }
  return result;
}
