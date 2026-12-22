import type { Prisma, SystemRole } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { KIND_LABEL } from "@/lib/calendar/kinds";
import { colomboDayBounds } from "@/lib/calendar/time";
import { actorFor, type Actor } from "@/server/calendar/core";
import { myCalendarProjectIds, stillOnMyCalendar } from "@/server/calendar/queries";
import {
  cellOutcome,
  fitDay,
  hoursAfterReview,
  minutesLabel,
  planCalendarWeek,
  targetLabel,
  workTaskKey,
  type CalendarDecision,
  type CalendarItem,
  type CalendarPlan,
  type CalendarWeekView,
  type CellReview,
  type SavedCell,
  type SavedDecision,
  type WeekCommitment,
} from "./calendar-autofill";
import { categoryLabel, roundHours, type RowRef } from "./grid";
import { loadLoggableProjects } from "./load";
import { addDays, durationHours, isWeekEditable, weekDates } from "./week";

const toDateString = (date: Date) => date.toISOString().slice(0, 10);
const toDbDate = (date: string) => new Date(`${date}T00:00:00Z`);

export interface CalendarEmployee {
  id: string;
  fullName: string;
  departmentId: string;
  isActive: boolean;
  systemRole: SystemRole;
}

/** Who is asking, and the projects they can log time to */
export interface CalendarOwner {
  employeeId: string;
  actor: Actor;
  projects: Map<string, string>;
}

export async function calendarOwner(employee: CalendarEmployee): Promise<CalendarOwner> {
  const [actor, projects] = await Promise.all([
    actorFor(employee),
    loadLoggableProjects(employee.id),
  ]);
  return {
    employeeId: employee.id,
    actor,
    projects: new Map(projects.map((p) => [p.id, p.name])),
  };
}

const SHEET = {
  id: true,
  weekStart: true,
  status: true,
  entries: {
    select: {
      id: true,
      date: true,
      taskId: true,
      category: true,
      hours: true,
      startTime: true,
      endTime: true,
      title: true,
      source: true,
      editedByUser: true,
      calendarHours: true,
      task: { select: { source: true, projectId: true, title: true, workCategory: true } },
      project: { select: { name: true } },
      notes: { select: { id: true, hours: true, commitmentId: true, scheduleVersion: true } },
    },
  },
  calendarItems: {
    include: { commitment: { select: { title: true, category: true, kind: true } } },
  },
} satisfies Prisma.TimesheetSelect;

export type CalendarSheet = Prisma.TimesheetGetPayload<{ select: typeof SHEET }>;
type SheetEntry = CalendarSheet["entries"][number];

/** A saved cell with the row it is on */
export interface SheetCell extends SavedCell {
  rowId: string;
  row: RowRef;
  rowLabel: string;
  /** Notes made by the older "Add to timesheet", linked to a commitment */
  linkedNotes: string[];
  /** The hours of those notes */
  linkedHours: number;
}

/** One week as saved, next to what the calendar says now */
export interface CalendarWeekState {
  weekStart: string;
  sheet: CalendarSheet | null;
  plan: CalendarPlan;
  cells: SheetCell[];
}

function hoursOf(entry: SheetEntry): number {
  if (entry.hours !== null) return Number(entry.hours);
  return entry.startTime && entry.endTime ? durationHours(entry.startTime, entry.endTime) : 0;
}

/** Each day's hours, old calendar entries included */
export function dayHours(sheet: CalendarSheet | null): Map<string, number> {
  const days = new Map<string, number>();
  for (const entry of sheet?.entries ?? []) {
    const date = toDateString(entry.date);
    days.set(date, roundHours((days.get(date) ?? 0) + hoursOf(entry)));
  }
  return days;
}

/** Entries from the old calendar: their clock times are known */
function loggedTimes(sheet: CalendarSheet | null) {
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  return (sheet?.entries ?? []).flatMap((entry) =>
    entry.startTime && entry.endTime && !entry.taskId && !entry.category
      ? [
          {
            date: toDateString(entry.date),
            startMinutes: minutes(entry.startTime),
            endMinutes: minutes(entry.endTime),
          },
        ]
      : [],
  );
}

function sheetCells(sheet: CalendarSheet, calendarTasks: Map<string, string>): SheetCell[] {
  return sheet.entries.flatMap((entry) => {
    // Old calendar entries have no row on the grid
    if (!entry.taskId && !entry.category) return [];
    const workKey = entry.task && workTaskKey(entry.task.projectId, entry.task.workCategory);
    const isCalendarRow = workKey !== null && calendarTasks.get(workKey) === entry.taskId;
    const linked = entry.notes.filter((note) => note.commitmentId !== null);
    return [
      {
        entryId: entry.id,
        target: entry.category
          ? `cat:${entry.category}`
          : isCalendarRow
            ? `project:${workKey}`
            : `task:${entry.taskId}`,
        date: toDateString(entry.date),
        hours: hoursOf(entry),
        fromCalendar: entry.source === "CALENDAR",
        edited: entry.editedByUser,
        calendarHours: entry.calendarHours === null ? null : Number(entry.calendarHours),
        notedHours: roundHours(entry.notes.reduce((sum, note) => sum + Number(note.hours), 0)),
        noteCount: entry.notes.length,
        rowId: entry.category ? `cat:${entry.category}` : `task:${entry.taskId}`,
        row: entry.category ? { category: entry.category } : { taskId: entry.taskId! },
        rowLabel: entry.category
          ? categoryLabel(entry.category)
          : isCalendarRow && entry.project
            ? `${entry.task!.title} · ${entry.project.name}`
            : entry.title,
        linkedNotes: linked.map((note) => note.commitmentId!),
        linkedHours: roundHours(linked.reduce((sum, note) => sum + Number(note.hours), 0)),
      },
    ];
  });
}

/** What the person decided per commitment on one timesheet */
function decisionsOf(sheet: CalendarSheet | null): SavedDecision[] {
  const found = new Map<string, SavedDecision>();
  for (const row of sheet?.calendarItems ?? []) {
    if (!row.commitmentId) continue;
    const other = found.get(row.commitmentId);
    if (!other || (other.decision === "AUTO" && row.decision !== "AUTO")) {
      found.set(row.commitmentId, {
        commitmentId: row.commitmentId,
        decision: row.decision as CalendarDecision,
        overlapWins: [...new Set([...(other?.overlapWins ?? []), ...row.overlapWins])],
        scheduleVersion: row.scheduleVersion,
      });
    }
  }
  // Meetings added with the older "Add to timesheet": the person chose them
  for (const note of sheet?.entries.flatMap((entry) => entry.notes) ?? []) {
    if (!note.commitmentId || (found.get(note.commitmentId)?.decision ?? "AUTO") !== "AUTO") continue;
    found.set(note.commitmentId, {
      commitmentId: note.commitmentId,
      decision: "CONFIRMED",
      overlapWins: found.get(note.commitmentId)?.overlapWins ?? [],
      scheduleVersion: note.scheduleVersion ?? 1,
    });
  }
  return [...found.values()];
}

/**
 * Offers "Edit details" on the timesheet. The calendar's own check
 * (server/calendar/commitments.ts) decides when they save.
 */
function mayEdit(
  actor: Actor,
  c: { category: string; projectId: string | null; departmentId: string | null; createdById: string },
): boolean {
  switch (c.category) {
    case "PERSONAL":
      return c.createdById === actor.employeeId;
    case "PROJECT":
      return c.projectId !== null && actor.managedProjectIds.includes(c.projectId);
    case "DEPARTMENT":
      return c.departmentId !== null && actor.headedDepartmentId === c.departmentId;
    default:
      return actor.hasCompanyAuthority;
  }
}

/**
 * The given weeks as saved, next to what the person's own calendar says.
 * Only commitments they take part in and can still see, the same as on their
 * Calendar page. Pass a transaction as `db` to read inside it.
 */
export async function readCalendarWeeks(
  db: Prisma.TransactionClient,
  owner: CalendarOwner,
  weekStarts: string[],
  now: Date,
): Promise<Map<string, CalendarWeekState>> {
  const sorted = [...weekStarts].sort();
  const from = colomboDayBounds(sorted[0]).start;
  const to = colomboDayBounds(addDays(sorted[sorted.length - 1], 6)).end;

  // One after the other: a transaction has a single connection
  const sheets = await db.timesheet.findMany({
    where: { employeeId: owner.employeeId, weekStart: { in: weekStarts.map(toDbDate) } },
    select: SHEET,
  });
  const rows = await db.commitmentParticipant.findMany({
    where: {
      employeeId: owner.employeeId,
      removedAt: null,
      commitment: { startsAt: { lt: to }, endsAt: { gt: from } },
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
          status: true,
          countsAsWork: true,
          workCategory: true,
          workProjectId: true,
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
          workProject: { select: { name: true } },
          department: { select: { name: true } },
        },
      },
    },
  });
  const tasks = await db.projectTask.findMany({
    where: { projectId: { in: [...owner.projects.keys()] }, source: "CALENDAR", isActive: true },
    select: { id: true, projectId: true, workCategory: true },
    orderBy: { createdAt: "asc" },
  });

  const calendarTasks = new Map<string, string>();
  for (const task of tasks) {
    const key = workTaskKey(task.projectId, task.workCategory);
    if (!calendarTasks.has(key)) calendarTasks.set(key, task.id);
  }
  const projectIds = myCalendarProjectIds(owner.actor);
  const commitments: WeekCommitment[] = rows
    .filter(({ commitment: c }) =>
      stillOnMyCalendar(owner.actor, c, projectIds, now.getTime()),
    )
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
      scopeName: c.project?.name ?? c.workProject?.name ?? c.department?.name ?? null,
      scheduleVersion: c.scheduleVersion,
      myStatus: status,
      isOrganiser,
      cancelled: c.status === "CANCELLED",
      countsAsWork: c.countsAsWork,
      workCategory: c.workCategory,
      workProjectId: c.workProjectId,
      canEdit: mayEdit(owner.actor, c),
    }));

  return new Map(
    weekStarts.map((weekStart) => {
      const sheet = sheets.find((s) => toDateString(s.weekStart) === weekStart) ?? null;
      return [
        weekStart,
        {
          weekStart,
          sheet,
          plan: planCalendarWeek({
            weekDates: weekDates(weekStart),
            commitments,
            decisions: decisionsOf(sheet),
            projects: owner.projects,
            calendarTasks,
            logged: loggedTimes(sheet),
            now,
          }),
          cells: sheet ? sheetCells(sheet, calendarTasks) : [],
        },
      ];
    }),
  );
}

const cellKeyOf = (cell: { target: string; date: string }) => `${cell.target}|${cell.date}`;

/** What auto-fill would put in each cell it looks after, day by day */
export function fillCells(state: CalendarWeekState) {
  const saved = new Map(state.cells.map((cell) => [cellKeyOf(cell), cell]));
  const totals = dayHours(state.sheet);
  const fills = state.plan.cells.filter(
    (cell) => cellOutcome(cell.hours, saved.get(cell.key) ?? null) === "fill",
  );
  const current = (cell: { key: string }) => saved.get(cell.key)?.hours ?? 0;
  // Filled in earlier, and the calendar has nothing there any more
  const planned = new Set(state.plan.cells.map((cell) => cell.key));
  const gone = state.cells.filter(
    (cell) =>
      cell.fromCalendar && !planned.has(cellKeyOf(cell)) && cellOutcome(0, cell) === "fill",
  );
  const placed = [...new Set(fills.map((cell) => cell.date))].flatMap((date) => {
    const day = fills.filter((cell) => cell.date === date);
    const leaving = gone.filter((cell) => cell.date === date);
    const looked = [...day.map(current), ...leaving.map((cell) => cell.hours)];
    const other = (totals.get(date) ?? 0) - looked.reduce((sum, hours) => sum + hours, 0);
    return fitDay(day, current, other);
  });
  return { placed, gone, saved };
}

/** What the page shows for a week that can still be changed */
function openView(state: CalendarWeekState): CalendarWeekView {
  const { placed, saved } = fillCells(state);
  const planned = new Map(state.plan.cells.map((cell) => [cell.key, cell.hours]));
  const reviews: CellReview[] = [];
  for (const [key, cell] of saved) {
    const calendar = planned.get(key) ?? 0;
    if (cellOutcome(calendar, cell) !== "review") continue;
    // Older linked notes are taken over at the next sync, not asked about
    if (!cell.fromCalendar && cell.calendarHours === null && cell.linkedNotes.length > 0) continue;
    reviews.push({
      cellKey: `${cell.rowId}|${cell.date}`,
      date: cell.date,
      row: cell.row,
      rowLabel: cell.rowLabel,
      hours: cell.hours,
      before: cell.calendarHours ?? 0,
      calendar,
      after: hoursAfterReview(calendar, cell),
      manual: !cell.fromCalendar,
    });
  }
  return {
    ...addedView(state.plan.items, state.cells),
    items: state.plan.items,
    reviews: reviews.sort((a, b) => a.date.localeCompare(b.date)),
    overlaps: state.plan.overlaps,
    held: placed
      .filter((item) => item.held > 0)
      .map((item) => ({
        date: item.cell.date,
        hours: item.held,
        rowLabel: targetLabel(item.cell.target),
      })),
    weekend: state.plan.weekend,
  };
}

function addedView(items: CalendarItem[], cells: SheetCell[]) {
  const filled = cells.filter((cell) => cell.fromCalendar);
  const keys = new Set(filled.map((cell) => `${cell.rowId}|${cell.date}`));
  const activities = new Set(
    items
      .filter(
        (item) =>
          item.state === "counted" &&
          item.cellKey !== null &&
          keys.has(item.cellKey) &&
          item.countedMinutes + item.overlapMinutes > 0,
      )
      .map((item) => item.key.replace(/:\d+$/, "")),
  );
  return {
    added: {
      activities: activities.size,
      hours: roundHours(
        filled.reduce((sum, cell) => sum + Math.min(cell.hours, cell.calendarHours ?? 0), 0),
      ),
    },
    adjusted: filled.filter((cell) => cell.edited).length,
  };
}

/**
 * A submitted or approved week: what was counted when it was sent, from the
 * rows saved then. Later calendar changes don't show in it.
 */
function lockedView(state: CalendarWeekState): CalendarWeekView {
  const sheet = state.sheet!;
  const cellByEntry = new Map(state.cells.map((cell) => [cell.entryId, cell]));
  const linked = new Map<string, { cell: SheetCell; minutes: number }>();
  for (const entry of sheet.entries) {
    const cell = cellByEntry.get(entry.id);
    for (const note of entry.notes) {
      if (cell && note.commitmentId) {
        linked.set(note.commitmentId, { cell, minutes: Number(note.hours) * 60 });
      }
    }
  }
  const rows = new Map(
    sheet.calendarItems.map((row) => [row.commitmentId ? `${row.commitmentId}:${row.part}` : row.id, row]),
  );
  const none = { countedMinutes: 0, overlapMinutes: 0, contestedMinutes: 0, movedSince: false };

  const items: CalendarItem[] = state.plan.items.map((item) => {
    const row = rows.get(item.key);
    rows.delete(item.key);
    const cell = row?.entryId ? cellByEntry.get(row.entryId) : linked.get(item.id)?.cell;
    if (cell) {
      const countedMinutes = row ? row.countedMinutes : linked.get(item.id)!.minutes;
      return {
        ...item,
        ...none,
        state: "counted",
        countedMinutes,
        overlapMinutes: row?.overlapMinutes ?? 0,
        targetLabel: cell.rowLabel,
        cellKey: `${cell.rowId}|${cell.date}`,
        reason: `On this timesheet: ${cell.rowLabel}.`,
      };
    }
    const waits = ["counted", "allDay", "future"].includes(item.state);
    return {
      ...item,
      ...none,
      cellKey: null,
      ...(waits ? { state: "notAdded" as const, reason: "Not on this timesheet." } : {}),
    };
  });

  // Counted then, but moved to another week, cancelled for the person or deleted since
  for (const row of rows.values()) {
    const cell = row.entryId ? cellByEntry.get(row.entryId) : undefined;
    if (!cell) continue;
    const date = toDateString(row.date);
    const day = colomboDayBounds(date);
    const from = Math.max(0, (row.startsAt.getTime() - day.start.getTime()) / 60_000);
    const end = Math.min(1440, (row.endsAt.getTime() - day.start.getTime()) / 60_000);
    items.push({
      key: row.id,
      id: "",
      part: row.part,
      title: row.commitment?.title ?? "No longer on your calendar",
      category: row.commitment?.category ?? "PERSONAL",
      kind: row.commitment?.kind ?? "MEETING",
      date,
      startMinutes: from,
      endMinutes: Math.max(end, from),
      allDay: false,
      timeLabel: `${minutesLabel(from)}–${minutesLabel(end)}`,
      scopeName: null,
      activity: KIND_LABEL[row.commitment?.kind ?? "MEETING"],
      canEdit: false,
      unanswered: false,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      scheduleVersion: row.scheduleVersion,
      state: "counted",
      minutes: end - from,
      ...none,
      countedMinutes: row.countedMinutes,
      overlapMinutes: row.overlapMinutes,
      target: null,
      targetLabel: cell.rowLabel,
      cellKey: `${cell.rowId}|${cell.date}`,
      reason: "On this timesheet. The calendar changed after the week was submitted.",
    });
  }

  return {
    ...addedView(items, state.cells),
    items,
    reviews: [],
    overlaps: [],
    held: [],
    weekend: [],
  };
}

/** What My timesheet shows about the calendar, per week. Only reads. */
export async function loadCalendarWeeks(
  employee: CalendarEmployee,
  weekStarts: string[],
  now: Date = new Date(),
): Promise<Record<string, CalendarWeekView>> {
  if (weekStarts.length === 0) return {};
  const owner = await calendarOwner(employee);
  const states = await readCalendarWeeks(prisma, owner, weekStarts, now);
  return Object.fromEntries(
    [...states].map(([weekStart, state]) => [
      weekStart,
      state.sheet && !isWeekEditable(state.sheet.status) ? lockedView(state) : openView(state),
    ]),
  );
}
