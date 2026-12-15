import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";

export const metadata: Metadata = { title: "Department projects" };

// Not in the sidebar menu. The role is checked on every request (others are
// sent to /dashboard), so this page can't be prerendered or instant.
export const instant = false;

export default async function DepartmentProjectsPage() {
  await requireRole(SystemRole.DEPARTMENT_HEAD);
  return (
    <PageHeader
      title="Department projects"
      description="Projects your department runs."
    />
  );
}
