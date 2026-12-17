import type { Metadata } from "next";
import { CalendarApp } from "@/components/calendar/CalendarApp";

export const metadata: Metadata = { title: "Calendar" };

// One Calendar page for every role; data and permissions come from /api/calendar,
// which checks the signed-in employee's current authority on every request.
export default function CalendarPage() {
  return <CalendarApp />;
}
