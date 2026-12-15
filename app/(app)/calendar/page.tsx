import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "Calendar" };

export default function CalendarPage() {
  return (
    <PageHeader
      title="Calendar"
      description="Your meetings and days off in one place."
    />
  );
}
