import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";

export const metadata: Metadata = { title: "My projects" };

export default function ProjectsPage() {
  return (
    <PageHeader
      title="My projects"
      description="The client projects you're assigned to."
    />
  );
}
