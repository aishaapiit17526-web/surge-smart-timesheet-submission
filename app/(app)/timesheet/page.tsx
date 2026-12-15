import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "My timesheet" };

export default function TimesheetPage() {
  return (
    <PageHeader
      title="My timesheet"
      description="Log and submit your hours for the week."
    />
  );
}
