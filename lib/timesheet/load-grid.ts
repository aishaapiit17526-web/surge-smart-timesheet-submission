import { prisma } from "@/lib/prisma";
import { loadWeekApprovals } from "@/server/timesheet-approvals/queries";
import { entryHours } from "@/server/timesheet-approvals/workflow";
import {
  ALL_CATEGORIES,
  INTERNAL_CATEGORIES,
  roundHours,
  type CellNote,
  type GridCell,
  type GridGroup,
  type GridMode,
  type GridRow,
  type GridWeek,
  type InternalCategory,
  type TaskOption,
  type TaskSource,
  type WeekChip,
} from "./grid";
import { loadLoggableProjects } from "./load";
import { loadNonWorkingDays } from "./load-non-working-days";
import {
  TIME_ZONE,
  addDays,
  localDateTime,
  shortDate,
  weekDates,
} from "./week";
import {
  groupByDate,
  nonWorkingDateSet,
  weeklyTargetHours,
} from "./working-days";

/** Weeks before this one in the week picker */
export const PAST_WEEKS = 7;
/** Weeks after this one in the week picker */
// Weeks that haven't started can't be filled in, so none are shown: the
// newest week is this one
export const FUTURE_WEEKS = 0;

const toDateString = (date: Date) => date.toISOString().slice(0, 10);
const toDbDate = (date: string) => new Date(`${date}T00:00:00Z`);

/** A timestamp -> the day it was in Sri Lanka, e.g. "2026-12-11" */
function localDay(date: Date | null): string | null {
  return date ? localDateTime(TIME_ZONE, date).today : null;
}

function emptyCells(days: string[]): GridCell[] {
  return days.map((date) => ({
    date,
    entryId: null,
    hours: 0,
    notes: [],
    returned: null,
  }));
}

type TaskInfo = {
  id: string;
  key: string | null;
  title: string;
  status: string | null;
  source: TaskSource;
  projectId: string;
};

function taskSub(task: TaskInfo, projectName: string | undefined): string {
  // One "Project meetings" row per project, so say which project
  if (task.source === "CALENDAR") {
    return projectName ? `${projectName} · from the calendar` : "From the calendar";
  }
  const from = task.source === "JIRA" ? "Jira" : "Added by the PM";
  return task.status ? `${from} · ${task.status}` : from;
}

/**
 * Everything My timesheet shows: this week, the weeks before it and the
 * next two, newest first, each as rows of tasks with hours per day.
 * Server only: it talks to the database.
 */
export async function loadTimesheetGrid(
  employeeId: string,
  currentWeekStart: string,
): Promise<{ weeks: GridWeek[]; taskOptions: TaskOption[] }> {
  const firstWeek = addDays(currentWeekStart, -7 * PAST_WEEKS);
  const lastWeek = addDays(currentWeekStart, 7 * FUTURE_WEEKS);

  const [projects, timesheets, assigned, nonWorking] = await Promise.all([
    loadLoggableProjects(employeeId),
    prisma.timesheet.findMany({
      where: {
        employeeId,
        weekStart: { gte: toDbDate(firstWeek), lte: toDbDate(lastWeek) },
      },
      include: {
        decidedBy: { select: { fullName: true } },
        entries: {
          orderBy: [{ date: "asc" }, { createdAt: "asc" }],
          include: {
            project: { select: { id: true, name: true, jiraProjectKey: true } },
            task: {
              select: {
                id: true,
                key: true,
                title: true,
                status: true,
                source: true,
                projectId: true,
              },
            },
            notes: { orderBy: { position: "asc" } },
          },
        },
        // Tasks the person added as rows, with or without hours
        tasks: {
          select: {
            task: {
              select: {
                id: true,
                key: true,
                title: true,
                status: true,
                source: true,
                projectId: true,
                isActive: true,
              },
            },
          },
        },
      },
    }),
    // Tasks for this person: always a row on weeks they can fill in
    prisma.projectTask.findMany({
      where: { assigneeId: employeeId, isActive: true },
      select: {
        id: true,
        key: true,
        title: true,
        status: true,
        source: true,
        projectId: true,
      },
      orderBy: [{ key: "asc" }, { title: "asc" }],
    }),
    loadNonWorkingDays(firstWeek, addDays(lastWeek, 6)),
  ]);
  const nonWorkingDates = nonWorkingDateSet(nonWorking);
  const nonWorkingByDate = groupByDate(nonWorking);

  const projectIds = new Set(projects.map((project) => project.id));
  const projectInfo = new Map<
    string,
    { name: string; jiraProjectKey: string | null }
  >();
  const projectRows = await prisma.project.findMany({
    where: {
      id: {
        in: [
          ...projectIds,
          ...timesheets.flatMap((t) =>
            t.entries
              .map((e) => e.projectId)
              .filter((id): id is string => id !== null),
          ),
        ],
      },
    },
    select: { id: true, name: true, jiraProjectKey: true },
  });
  for (const project of projectRows) {
    projectInfo.set(project.id, {
      name: project.name,
      jiraProjectKey: project.jiraProjectKey,
    });
  }

  // Every active task on the person's projects can be added as a row
  const openTasks = await prisma.projectTask.findMany({
    where: { projectId: { in: [...projectIds] }, isActive: true },
    select: { id: true, key: true, title: true, projectId: true },
    orderBy: [{ key: "asc" }, { title: "asc" }],
  });
  const taskOptions: TaskOption[] = openTasks.map((task) => ({
    taskId: task.id,
    key: task.key,
    title: task.title,
    projectId: task.projectId,
    projectName: projectInfo.get(task.projectId)?.name ?? "Project",
  }));
  const myTasks = assigned.filter((task) => projectIds.has(task.projectId));

  const approvals = await loadWeekApprovals(
    employeeId,
    timesheets.filter((t) => t.status !== "DRAFT").map((t) => t.id),
  );

  const weeks: GridWeek[] = [];
  for (
    let weekStart = lastWeek;
    weekStart >= firstWeek;
    weekStart = addDays(weekStart, -7)
  ) {
    const days = weekDates(weekStart);
    const timesheet = timesheets.find(
      (t) => toDateString(t.weekStart) === weekStart,
    );
    const approval = timesheet ? (approvals.get(timesheet.id) ?? null) : null;
    const isCurrent = weekStart === currentWeekStart;
    const isUpcoming = weekStart > currentWeekStart;

    // --- Status -----------------------------------------------------------
    let mode: GridMode;
    let chip: WeekChip;
    let sub: string;
    const returnNotes: { by: string; reason: string }[] = [];
    const submitted = localDay(timesheet?.submittedAt ?? null);

    if (isUpcoming) {
      mode = "upcoming";
      chip = "Upcoming";
      sub =
        weekStart === addDays(currentWeekStart, 7)
          ? "Next week"
          : `Starts ${shortDate(weekStart)}`;
    } else if (!timesheet || timesheet.status === "DRAFT") {
      mode = "edit";
      chip = "Draft";
      sub = isCurrent ? "This week" : "Not submitted yet";
    } else if (timesheet.status === "REJECTED") {
      // Sent back as a whole (the older one-step approval)
      mode = "edit";
      chip = "Returned";
      const by = timesheet.decidedBy?.fullName ?? "your reviewer";
      sub = `Sent back by ${by}`;
      if (timesheet.comment) returnNotes.push({ by, reason: timesheet.comment });
    } else if (timesheet.status === "APPROVED") {
      mode = "readonly";
      chip = "Approved";
      sub = timesheet.decidedBy
        ? `Approved by ${timesheet.decidedBy.fullName}`
        : "Approved";
    } else if (approval?.canResubmit) {
      mode = "corrections";
      chip = "Returned";
      sub = "Changes requested";
      for (const item of approval.returns) {
        if (item.removed) continue;
        if (
          !returnNotes.some(
            (note) => note.by === item.by && note.reason === item.reason,
          )
        ) {
          returnNotes.push({ by: item.by, reason: item.reason });
        }
      }
    } else {
      mode = "readonly";
      chip = "Pending Approval";
      sub = submitted ? `Submitted ${shortDate(submitted)}` : "Submitted";
    }

    // Open returns by entry, so their cells can be marked and changed
    const returnedEntries = new Map<string, { reason: string; by: string }>();
    for (const item of approval?.returns ?? []) {
      if (item.entryId && !item.removed) {
        returnedEntries.set(item.entryId, { reason: item.reason, by: item.by });
      }
    }

    // --- Rows ---------------------------------------------------------------
    const fillable = mode === "edit" || mode === "upcoming";
    const taskRows = new Map<string, { task: TaskInfo; row: GridRow }>();
    const categoryRows = new Map<InternalCategory, GridRow>();
    const oldRows = new Map<string, { projectId: string | null; row: GridRow }>();

    function rowForTask(task: TaskInfo): GridRow {
      let found = taskRows.get(task.id);
      if (!found) {
        found = {
          task,
          row: {
            id: `task:${task.id}`,
            ref: { taskId: task.id },
            source: task.source,
            key: task.key,
            title: task.title,
            sub: taskSub(task, projectInfo.get(task.projectId)?.name),
            cells: emptyCells(days),
          },
        };
        taskRows.set(task.id, found);
      }
      return found.row;
    }

    function rowForCategory(category: InternalCategory): GridRow {
      let row = categoryRows.get(category);
      if (!row) {
        const info = ALL_CATEGORIES.find((c) => c.value === category)!;
        row = {
          id: `cat:${category}`,
          ref: { category },
          source: null,
          key: null,
          title: info.label,
          sub: info.hint,
          cells: emptyCells(days),
        };
        categoryRows.set(category, row);
      }
      return row;
    }

    if (fillable) {
      for (const task of myTasks) rowForTask(task);
      for (const category of INTERNAL_CATEGORIES) rowForCategory(category.value);
    }

    if (mode === "edit") {
      for (const { task } of timesheet?.tasks ?? []) {
        // Without hours, a closed task or one of a project the person left goes
        if (task.isActive && projectIds.has(task.projectId)) rowForTask(task);
      }
    }

    for (const entry of timesheet?.entries ?? []) {
      const day = days.indexOf(toDateString(entry.date));
      if (day === -1) continue;
      const hours = roundHours(entryHours(entry));
      const notes: CellNote[] = entry.notes.map((note) => ({
        hours: Number(note.hours),
        text: note.text,
        commitmentId: note.commitmentId,
      }));

      let row: GridRow;
      if (entry.task) {
        row = rowForTask(entry.task);
      } else if (entry.category) {
        row = rowForCategory(entry.category);
      } else {
        // Time logged on the old calendar: shown, but changed only there
        const key = `${entry.projectId ?? "internal"}|${entry.title}`;
        let found = oldRows.get(key);
        if (!found) {
          found = {
            projectId: entry.projectId,
            row: {
              id: `old:${oldRows.size}`,
              ref: null,
              source: null,
              key: null,
              title: entry.title || "Earlier entry",
              sub: "Logged on the old calendar",
              cells: emptyCells(days),
            },
          };
          oldRows.set(key, found);
        }
        row = found.row;
        // A calendar note has no hours of its own
        if (entry.description) notes.push({ hours: 0, text: entry.description });
      }

      const cell = row.cells[day];
      cell.hours = roundHours(cell.hours + hours);
      cell.notes.push(...notes);
      // Old rows can hold several entries a day; only grid cells keep the id
      cell.entryId = row.ref ? entry.id : null;
      if (row.ref && entry.source === "CALENDAR") {
        cell.calendar = {
          hours: Number(entry.calendarHours ?? 0),
          edited: entry.editedByUser,
        };
      }
      cell.returned = returnedEntries.get(entry.id) ?? cell.returned;
    }

    // --- Groups ---------------------------------------------------------------
    const groups: GridGroup[] = [];
    const groupProjectIds = [
      ...new Set([
        ...[...taskRows.values()].map(({ task }) => task.projectId),
        ...[...oldRows.values()]
          .map(({ projectId }) => projectId)
          .filter((id): id is string => id !== null),
      ]),
    ].sort((a, b) =>
      (projectInfo.get(a)?.name ?? "").localeCompare(
        projectInfo.get(b)?.name ?? "",
      ),
    );
    for (const projectId of groupProjectIds) {
      const info = projectInfo.get(projectId);
      const rows = [
        ...[...taskRows.values()]
          .filter(({ task }) => task.projectId === projectId)
          .map(({ row }) => row)
          .sort((a, b) => (a.key ?? a.title).localeCompare(b.key ?? b.title, undefined, { numeric: true })),
        ...[...oldRows.values()]
          .filter((old) => old.projectId === projectId)
          .map(({ row }) => row),
      ];
      groups.push({
        id: `project:${projectId}`,
        name: info?.name ?? "Project",
        sub: info?.jiraProjectKey
          ? `${info.jiraProjectKey} · tasks from Jira`
          : "project tasks",
        rows,
      });
    }
    const internalRows = [
      ...ALL_CATEGORIES.map((c) => categoryRows.get(c.value)).filter(
        (row): row is GridRow => row !== undefined,
      ),
      ...[...oldRows.values()]
        .filter((old) => old.projectId === null)
        .map(({ row }) => row),
    ];
    if (internalRows.length > 0) {
      groups.push({
        id: "internal",
        // Not shown as a heading on the grid; the hours form shows it
        // under the row name
        name: "General work",
        sub: "not for a project",
        rows: internalRows,
      });
    }

    weeks.push({
      weekStart,
      timesheetId: timesheet?.id ?? null,
      submissionVersion: timesheet?.submissionVersion ?? 0,
      canRecall: approval?.canRecall ?? false,
      mode,
      chip,
      sub,
      statusDetail: approval?.nextAction ?? "",
      groups,
      returnNotes,
      targetHours: weeklyTargetHours(weekStart, nonWorkingDates),
      nonWorkingDays: nonWorkingByDate
        .filter((d) => days.includes(d.date))
        .map(({ date, names }) => ({ date, names })),
    });
  }

  return { weeks, taskOptions };
}
