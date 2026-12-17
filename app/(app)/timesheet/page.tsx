import type { Metadata } from "next";
import {
  SAMPLE_CURRENT_WEEK,
  SAMPLE_NOW,
  SAMPLE_PROJECTS,
  SAMPLE_TODAY,
  SAMPLE_WEEKS,
} from "@/lib/timesheet/sample-data";
import { TimesheetScreen } from "./timesheet-screen";

export const metadata: Metadata = { title: "My timesheet" };

// Sample data for now. When the database is connected, this page will load
// the signed-in employee's weeks instead and pass them in the same shape.
export default function TimesheetPage() {
  return (
    <TimesheetScreen
      currentWeekStart={SAMPLE_CURRENT_WEEK}
      today={SAMPLE_TODAY}
      now={SAMPLE_NOW}
      projects={SAMPLE_PROJECTS}
      initialWeeks={SAMPLE_WEEKS}
    />
  );
}
