import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";

export const metadata: Metadata = { title: "Connector requests" };

// Not in the sidebar menu. The role is checked on every request (others are
// sent to /dashboard), so this page can't be prerendered or instant.
export const instant = false;

export default async function ConnectorRequestsPage() {
  await requireRole(SystemRole.IT_ADMIN);
  return (
    <PageHeader
      title="Connector requests"
      description="Approve or reject requests to connect tools."
    />
  );
}
