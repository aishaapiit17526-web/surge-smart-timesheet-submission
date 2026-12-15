import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "Project team" };

export default function ProjectTeamPage() {
  return (
    <PageHeader
      title="Project team"
      description="The people working on this project and their roles."
    />
  );
}
