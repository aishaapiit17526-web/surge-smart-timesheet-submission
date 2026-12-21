"use client";

import { useState, useTransition } from "react";
import type { JiraTaskSyncResult } from "@/lib/connectors/jira-shared";
import {
  STANDARD_WEEK_HOURS,
  formatCellHours,
  formatDuration,
  gridDayTotals,
  weekOvertime,
  type GridGroup,
  type GridWeek,
  type TaskOption,
} from "@/lib/timesheet/grid";
import {
  shortDate,
  submitReminderAt,
  weekDates,
  weekRangeLabel,
} from "@/lib/timesheet/week";
import { resubmitTimesheet, submitTimesheet } from "./actions";
import { HoursGrid } from "./hours-grid";
import { WeekPicker } from "./week-picker";

/**
 * My timesheet: one week at a time as a grid of tasks and days. The date
 * bar at the top moves between weeks. Saving goes through the Server
 * Actions in actions.ts, which then reload `weeks` from the server.
 */
export function TimesheetScreen({
  currentWeekStart,
  today,
  now,
  weeks,
  taskOptions,
  openWeek,
  jira,
}: {
  currentWeekStart: string;
  today: string;
  now: string;
  /** Newest first: two weeks ahead, this week and the weeks before it */
  weeks: GridWeek[];
  /** Tasks on the person's projects that can be added as rows */
  taskOptions: TaskOption[];
  /** The week to show first */
  openWeek: string;
  /** How bringing in the person's Jira tasks went */
  jira: JiraTaskSyncResult;
}) {
  const [selected, setSelected] = useState(openWeek);
  // Task rows added with "+ Add a task", per week, until hours are saved
  const [addedTasks, setAddedTasks] = useState<Record<string, TaskOption[]>>({});
  const [message, setMessage] = useState("");
  const [submitting, startSubmitting] = useTransition();

  const week = weeks.find((item) => item.weekStart === selected) ?? weeks[0];
  const groups = withAddedTasks(week, addedTasks[week.weekStart] ?? []);
  const dayTotals = gridDayTotals(groups);
  const total = dayTotals.reduce((sum, hours) => sum + hours, 0);
  const target = week.targetHours;
  const overtime = weekOvertime(dayTotals, target);

  const shownTaskIds = new Set(
    groups.flatMap((group) =>
      group.rows.flatMap((row) => (row.ref?.taskId ? [row.ref.taskId] : [])),
    ),
  );
  const addableTasks = taskOptions.filter((task) => !shownTaskIds.has(task.taskId));

  // Past weeks with time in them, still not submitted after Friday 18:00.
  // Empty weeks (nothing logged) don't get a reminder.
  const dueWeeks = weeks.filter((item) => {
    if (item.mode !== "edit" || item.weekStart > currentWeekStart) return false;
    if (gridDayTotals(item.groups).every((hours) => hours === 0)) return false;
    const { date, time } = submitReminderAt(item.weekStart);
    return today > date || (today === date && now >= time);
  });

  const canSubmit = week.mode === "edit" || week.mode === "corrections";

  function selectWeek(weekStart: string) {
    setSelected(weekStart);
    setMessage("");
  }

  function submit() {
    startSubmitting(async () => {
      const result =
        week.mode === "corrections" && week.timesheetId
          ? await resubmitTimesheet(week.timesheetId, week.submissionVersion, "")
          : await submitTimesheet(week.weekStart);
      setMessage(
        result.ok
          ? "Submitted for approval. This week is now read only."
          : result.error,
      );
    });
  }

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sub m-0 text-xs">Weekly timesheet</p>
          <h1 className="font-heading text-ink desktop:text-[36px] m-0 mt-2 text-[30px] leading-[1.15] font-semibold tracking-[-0.02em]">
            My timesheet,{" "}
            <span className="font-light">{weekRangeLabel(week.weekStart)}.</span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canSubmit && (
            <button
              type="button"
              onClick={submit}
              disabled={submitting || total === 0}
              className="focus-ring bg-brand-strong shadow-button-red min-h-12 rounded-full px-[22px] text-sm font-semibold text-white disabled:opacity-60"
            >
              {submitting ? "Submitting…" : "Submit timesheet"}
            </button>
          )}
          <WeekPicker
            weeks={weeks}
            currentWeekStart={currentWeekStart}
            selected={week.weekStart}
            onSelect={selectWeek}
          />
        </div>
      </header>

      <p role="status" className="text-sub m-0 min-h-0 text-sm empty:hidden">
        {message}
      </p>

      {dueWeeks.length > 0 && (
        <section
          aria-label="Reminders"
          className="glass border-brand flex flex-col gap-2 rounded-[18px] border-l-4 px-5 py-3.5"
        >
          {dueWeeks.map((due) => (
            <div key={due.weekStart} className="flex flex-wrap items-center gap-3">
              <p className="text-ink m-0 min-w-0 flex-1 text-sm">
                <span className="font-semibold">
                  Your timesheet for {weekRangeLabel(due.weekStart)} isn&apos;t submitted.
                </span>{" "}
                <span className="text-body">Please submit it for approval.</span>
              </p>
              {due.weekStart !== week.weekStart && (
                <button
                  type="button"
                  onClick={() => selectWeek(due.weekStart)}
                  className="focus-ring bg-ink text-background h-9 rounded-full px-4 text-sm font-semibold"
                >
                  Open week
                </button>
              )}
            </div>
          ))}
        </section>
      )}

      <div className="glass flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[22px] px-5 py-4">
        <p className="m-0">
          <span className="text-ink text-[30px] font-semibold">
            {formatCellHours(total)}
          </span>{" "}
          <span className="text-sub">of {target} hours</span>
        </p>
        <div
          aria-hidden="true"
          className="bg-ink/8 flex h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full"
        >
          <div
            className="bg-ink h-full"
            style={{
              width: `${total > 0 || target > 0 ? (Math.min(total, target) / Math.max(total, target)) * 100 : 0}%`,
            }}
          />
          {total > target && (
            <div
              className="bg-brand h-full"
              style={{
                width: `${((total - target) / total) * 100}%`,
              }}
            />
          )}
        </div>
        {overtime > 0 && (
          <span className="bg-danger-bg text-danger rounded-full px-3 py-1 text-xs font-semibold">
            {formatDuration(overtime)} overtime
          </span>
        )}
        {target < STANDARD_WEEK_HOURS && (
          <p className="text-sub m-0 w-full text-sm">
            {STANDARD_WEEK_HOURS - target} hours fewer this week:{" "}
            {week.nonWorkingDays
              .map((d) => `${shortDate(d.date)} ${d.names.join(" · ")}`)
              .join(", ")}
            . You can still log time on these days.
          </p>
        )}
      </div>

      <HoursGrid
        key={week.weekStart}
        week={week}
        groups={groups}
        dayTotals={dayTotals}
        today={today}
        addableTasks={addableTasks}
        jiraNote={jiraNote(jira)}
        onAddTask={(task) =>
          setAddedTasks({
            ...addedTasks,
            [week.weekStart]: [...(addedTasks[week.weekStart] ?? []), task],
          })
        }
      />

      {week.returnNotes.map((note, index) => (
        <p
          key={index}
          role="note"
          className="border-ink/8 bg-surface/55 text-body m-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 rounded-[14px] border px-4 py-3 text-[12.5px]"
        >
          <b className="text-ink font-semibold">Returned by {note.by}</b>
          <span>{note.reason}</span>
        </p>
      ))}
    </>
  );
}

/** The week's groups, with rows for tasks added on the page (empty cells) */
function withAddedTasks(week: GridWeek, added: TaskOption[]): GridGroup[] {
  if (added.length === 0) return week.groups;
  const groups = week.groups.map((group) => ({ ...group, rows: [...group.rows] }));
  for (const task of added) {
    const already = groups.some((group) =>
      group.rows.some((row) => row.ref?.taskId === task.taskId),
    );
    if (already) continue;
    const groupId = `project:${task.projectId}`;
    let group = groups.find((item) => item.id === groupId);
    if (!group) {
      group = { id: groupId, name: task.projectName, sub: "project tasks", rows: [] };
      // Projects go before Internal
      const internal = groups.findIndex((item) => item.id === "internal");
      groups.splice(internal === -1 ? groups.length : internal, 0, group);
    }
    group.rows.push({
      id: `task:${task.taskId}`,
      ref: { taskId: task.taskId },
      key: task.key,
      title: task.title,
      sub: "Added this week",
      cells: weekDates(week.weekStart).map((date) => ({
        date,
        entryId: null,
        hours: 0,
        notes: [],
        returned: null,
      })),
    });
  }
  return groups;
}

/** A line next to "Hours by task" only when Jira has a problem, or null */
function jiraNote(jira: JiraTaskSyncResult): string | null {
  switch (jira.status) {
    case "not-connected":
      return "Jira: IT hasn't connected the company Jira yet.";
    case "no-jira-user":
      return "Jira: no Jira user has your work email, so your issues can't be shown.";
    case "reconnect":
      return "Jira: IT needs to connect the company Jira again.";
    case "error":
      return "Jira couldn't be reached just now. Your saved hours are fine.";
    default:
      // Jira isn't set up, or not switched on for this person's projects
      return null;
  }
}
