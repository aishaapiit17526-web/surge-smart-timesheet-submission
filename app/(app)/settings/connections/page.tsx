import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "Connections" };

export default function ConnectionsPage() {
  return (
    <PageHeader
      title="Connections"
      description="Connect the tools that fill in your timesheet for you."
    />
  );
}
