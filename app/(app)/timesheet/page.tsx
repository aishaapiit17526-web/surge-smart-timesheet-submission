import type { Metadata } from "next";
import { syncMyJiraTasks } from "@/lib/connectors/jira";
import { requireEmployee } from "@/lib/permissions";
import { loadTimesheetGrid } from "@/lib/timesheet/load-grid";
import {
  TIME_ZONE,
  isValidDate,
  localDateTime,
  mondayOf,
} from "@/lib/timesheet/week";
import { TimesheetScreen } from "./timesheet-screen";

export const metadata: Metadata = { title: "My timesheet" };

// Shows the signed-in person's own timesheets, so there is nothing to
// prerender. Navigations into it wait for the server.
export const instant = false;

export default async function TimesheetPage({
  searchParams,
}: PageProps<"/timesheet">) {
  // No session -> /sign-in (the layout checks this too)
  const employee = await requireEmployee();

  // "Today" and "now" in Sri Lanka, not the server's UTC clock
  const { today, now } = localDateTime(TIME_ZONE, new Date());
  const currentWeekStart = mondayOf(today);
  // First bring in the person's Jira issues as task rows, then load the grid
  const jira = await syncMyJiraTasks(employee.id, currentWeekStart);
  const { weeks, taskOptions } = await loadTimesheetGrid(
    employee.id,
    currentWeekStart,
  );

  // ?week=2026-12-07 (from a notification) opens that week
  const week = (await searchParams).week;
  const openWeek =
    typeof week === "string" &&
    isValidDate(week) &&
    mondayOf(week) === week &&
    weeks.some((item) => item.weekStart === week)
      ? week
      : currentWeekStart;

  return (
    <TimesheetScreen
      // A new ?week= opens that week, even if the page is already open
      key={openWeek}
      currentWeekStart={currentWeekStart}
      today={today}
      now={now}
      weeks={weeks}
      taskOptions={taskOptions}
      openWeek={openWeek}
      jira={jira}
    />
  );
}
