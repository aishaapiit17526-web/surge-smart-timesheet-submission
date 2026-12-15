import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";

export const metadata: Metadata = { title: "Employees" };

// Not in the sidebar menu. The role is checked on every request (others are
// sent to /dashboard), so this page can't be prerendered or instant.
export const instant = false;

export default async function EmployeesPage() {
  await requireRole(SystemRole.HR);
  return (
    <PageHeader
      title="Employees"
      description="Add people and manage their access."
    />
  );
}
