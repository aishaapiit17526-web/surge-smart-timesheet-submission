import type { Metadata } from "next";
import { syncMyJiraTasks } from "@/lib/connectors/jira";
import { requireEmployee } from "@/lib/permissions";
import { loadCalendarWeeks } from "@/lib/timesheet/load-calendar-week";
import { PAST_WEEKS, loadTimesheetGrid } from "@/lib/timesheet/load-grid";
import {
  TIME_ZONE,
  addDays,
  isValidDate,
  localDateTime,
  mondayOf,
} from "@/lib/timesheet/week";
import { syncCalendarWeek } from "@/server/timesheet/calendar-time";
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
  // ?week=2026-12-07 (from a notification) opens that week
  const week = (await searchParams).week;
  const openWeek =
    typeof week === "string" &&
    isValidDate(week) &&
    mondayOf(week) === week &&
    week <= currentWeekStart &&
    week >= addDays(currentWeekStart, -7 * PAST_WEEKS)
      ? week
      : currentWeekStart;
  // Then fill in the week that opens from the person's calendar. Nothing is
  // written when it is up to date, submitted or approved.
  await syncCalendarWeek(employee, openWeek).catch((error: unknown) => {
    console.error("My timesheet: the calendar couldn't be synced", error);
  });
  const { weeks, taskOptions } = await loadTimesheetGrid(
    employee.id,
    currentWeekStart,
  );
  // The person's calendar for the same weeks, for the calendar beside the
  // grid. The timesheet still works if it can't be read.
  const calendar = await loadCalendarWeeks(
    employee,
    weeks.map((item) => item.weekStart),
  ).catch((error: unknown) => {
    console.error("My timesheet: the calendar couldn't be loaded", error);
    return null;
  });

  return (
    <TimesheetScreen
      // A new ?week= opens that week, even if the page is already open
      key={openWeek}
      currentWeekStart={currentWeekStart}
      today={today}
      now={now}
      weeks={weeks}
      taskOptions={taskOptions}
      calendar={calendar}
      openWeek={openWeek}
      jira={jira}
    />
  );
}
