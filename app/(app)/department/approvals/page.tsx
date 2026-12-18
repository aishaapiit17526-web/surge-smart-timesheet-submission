import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";

export const metadata: Metadata = { title: "Timesheet approvals" };

// Placeholder until timesheet approvals are built (F8). In the sidebar's
// Department section. The role is checked on every request (others are sent
// to /dashboard), so this page can't be prerendered or instant.
export const instant = false;

export default async function ApprovalsPage() {
  await requireRole(SystemRole.DEPARTMENT_HEAD);
  return (
    <PageHeader
      title="Timesheet approvals"
      description="Review timesheets submitted by your department."
    />
  );
}
