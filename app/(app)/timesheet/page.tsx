import type { Metadata } from "next";
import { loadJiraSuggestions } from "@/lib/connectors/jira";
import { requireEmployee } from "@/lib/permissions";
import { loadTimesheetWeeks } from "@/lib/timesheet/load";
import { TIME_ZONE, localDateTime, mondayOf } from "@/lib/timesheet/week";
import { TimesheetScreen } from "./timesheet-screen";

export const metadata: Metadata = { title: "My timesheet" };

// Shows the signed-in person's own timesheets, so there is nothing to
// prerender. Navigations into it wait for the server.
export const instant = false;

export default async function TimesheetPage() {
  // No session -> /sign-in (the layout checks this too)
  const employee = await requireEmployee();

  // "Today" and "now" in Sri Lanka, not the server's UTC clock
  const { today, now } = localDateTime(TIME_ZONE, new Date());
  const currentWeekStart = mondayOf(today);
  // Both at once: the database and Jira don't wait for each other
  const [{ weeks, hasApprover }, jira] = await Promise.all([
    loadTimesheetWeeks(employee.id, currentWeekStart),
    loadJiraSuggestions(employee.id, currentWeekStart),
  ]);

  return (
    <TimesheetScreen
      currentWeekStart={currentWeekStart}
      today={today}
      now={now}
      weeks={weeks}
      hasApprover={hasApprover}
      jira={jira}
    />
  );
}
