/*
 * "Copy last week" on My timesheet: which tasks and hours of an earlier week
 * can be filled in on this one. Plain functions, no React and no database:
 * the page uses them for the preview and the server for what it saves
 * (server/timesheet/copy-week.ts), so the two always agree.
 */
import {
  MAX_DAY_HOURS,
  gridDayTotals,
  roundHours,
  type GridCell,
  type GridGroup,
  type GridRow,
  type GridWeek,
  type RowRef,
  type TaskOption,
} from "./grid";
import { formatHours, weekDates } from "./week";

/** What the person ticked in the copy bar */
export interface CopyChoice {
  /** The tasks to add as rows */
  taskIds: string[];
  hours: boolean;
}

/** One empty cell that gets the hours of the same weekday */
export interface CopyCell {
  rowId: string;
  ref: RowRef;
  date: string;
  hours: number;
}

export interface CopyPlan {
  /** The Monday of the week it copies from */
  sourceWeekStart: string;
  /** Tasks with hours in that week that aren't rows in this one yet */
  missingTasks: TaskOption[];
  /** The missing tasks that were chosen */
  tasks: TaskOption[];
  cells: CopyCell[];
  /** The hours of all the cells together */
  totalHours: number;
}

/** The cell's hours without the ones that came from the calendar */
function copyableHours(cell: GridCell): number {
  const fromCalendar = cell.notes
    .filter((note) => note.commitmentId)
    .reduce((sum, note) => sum + note.hours, 0);
  return roundHours(Math.max(0, cell.hours - fromCalendar));
}

/**
 * The rows of a week whose hours can be copied. Not meetings, which come
 * from each week's own calendar, not entries from the old calendar, and not
 * tasks that are closed or on a project the person has left.
 */
function copyableRows(week: GridWeek, openTasks: Map<string, TaskOption>) {
  return week.groups
    .flatMap((group) => group.rows)
    .filter((row): row is GridRow & { ref: RowRef } => {
      if (!row.ref || row.source === "CALENDAR") return false;
      if (row.ref.category) return row.ref.category !== "MEETING";
      return row.ref.taskId !== undefined && openTasks.has(row.ref.taskId);
    })
    .filter((row) => row.cells.some((cell) => copyableHours(cell) > 0));
}

/**
 * What copying would fill in on `week`, or null when there is no earlier
 * week to copy from. Only empty cells are filled: hours that are already
 * there never change.
 */
export function planCopy(
  week: GridWeek,
  weeks: GridWeek[],
  taskOptions: TaskOption[],
  today: string,
  choice: CopyChoice,
): CopyPlan | null {
  const openTasks = new Map(taskOptions.map((task) => [task.taskId, task]));

  // The latest earlier week with something to copy: usually last week
  const source = weeks
    .filter((item) => item.weekStart < week.weekStart)
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart))
    .find((item) => copyableRows(item, openTasks).length > 0);
  if (!source) return null;
  const sourceRows = copyableRows(source, openTasks);

  const rowsHere = new Map(
    week.groups.flatMap((group) => group.rows).map((row) => [row.id, row]),
  );
  const missingTasks = sourceRows.flatMap((row) =>
    row.ref.taskId && !rowsHere.has(row.id)
      ? [openTasks.get(row.ref.taskId)!]
      : [],
  );
  const tasks = missingTasks.filter((task) =>
    choice.taskIds.includes(task.taskId),
  );

  const cells: CopyCell[] = [];
  if (choice.hours) {
    const adding = new Set(tasks.map((task) => task.taskId));
    const daysOff = new Set(week.nonWorkingDays.map((day) => day.date));
    const totals = gridDayTotals(week.groups);
    const dates = weekDates(week.weekStart);
    for (const row of sourceRows) {
      const here = rowsHere.get(row.id);
      if (!here && !(row.ref.taskId && adding.has(row.ref.taskId))) continue;
      row.cells.forEach((from, day) => {
        const hours = copyableHours(from);
        const date = dates[day];
        const filled =
          here && (here.cells[day].entryId || here.cells[day].hours > 0);
        if (hours === 0 || filled || date > today || daysOff.has(date)) return;
        // Too much for the day: leave the whole cell out
        if (roundHours(totals[day] + hours) > MAX_DAY_HOURS) return;
        totals[day] = roundHours(totals[day] + hours);
        cells.push({ rowId: row.id, ref: row.ref, date, hours });
      });
    }
  }

  return {
    sourceWeekStart: source.weekStart,
    missingTasks,
    tasks,
    cells,
    totalHours: roundHours(cells.reduce((sum, cell) => sum + cell.hours, 0)),
  };
}

/** "2 tasks, 21 h", "1 task", "19 h", or "" when nothing would be copied */
export function copySummary(plan: CopyPlan): string {
  const parts: string[] = [];
  if (plan.tasks.length > 0) {
    parts.push(
      plan.tasks.length === 1 ? "1 task" : `${plan.tasks.length} tasks`,
    );
  }
  if (plan.cells.length > 0) parts.push(formatHours(plan.totalHours));
  return parts.join(", ");
}

/** The week's groups as they will be after copying, for the preview */
export function previewCopy(week: GridWeek, plan: CopyPlan): GridGroup[] {
  const groups = week.groups.map((group) => ({
    ...group,
    rows: [...group.rows],
  }));

  for (const task of plan.tasks) {
    const id = `project:${task.projectId}`;
    let group = groups.find((item) => item.id === id);
    if (!group) {
      group = { id, name: task.projectName, sub: "project tasks", rows: [] };
      // Projects are in order of name, with Internal last
      const next = groups.findIndex(
        (item) =>
          item.id === "internal" ||
          item.name.localeCompare(task.projectName) > 0,
      );
      groups.splice(next === -1 ? groups.length : next, 0, group);
    }
    // Tasks are in order of key, before entries from the old calendar
    const next = group.rows.findIndex(
      (row) =>
        !row.ref ||
        (row.key ?? row.title).localeCompare(
          task.key ?? task.title,
          undefined,
          {
            numeric: true,
          },
        ) > 0,
    );
    group.rows.splice(next === -1 ? group.rows.length : next, 0, {
      id: `task:${task.taskId}`,
      ref: { taskId: task.taskId },
      source: null,
      key: task.key,
      title: task.title,
      sub: "Will be added",
      cells: weekDates(week.weekStart).map((date) => ({
        date,
        entryId: null,
        hours: 0,
        notes: [],
        returned: null,
      })),
    });
  }

  const filled = new Map(
    plan.cells.map((cell) => [`${cell.rowId}|${cell.date}`, cell.hours]),
  );
  return groups.map((group) => ({
    ...group,
    rows: group.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => {
        const hours = filled.get(`${row.id}|${cell.date}`);
        return hours === undefined ? cell : { ...cell, hours };
      }),
    })),
  }));
}
