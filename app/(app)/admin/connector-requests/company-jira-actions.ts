"use server";

import { revalidatePath } from "next/cache";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/**
 * IT admins only: removes the company Jira connection (its encrypted tokens
 * are deleted), so nobody gets Jira suggestions until IT connects again.
 * Time already logged from Jira stays in people's timesheets.
 */
export async function disconnectCompanyJira() {
  const employee = await requireRole(SystemRole.IT_ADMIN);

  const removed = await prisma.connectorAccount.deleteMany({
    where: { connector: "JIRA" },
  });
  if (removed.count > 0) {
    await prisma.auditLog.create({
      data: {
        actorId: employee.id,
        action: "CONNECTOR_DISCONNECTED",
        entityType: "ConnectorAccount",
        entityId: "JIRA",
      },
    });
  }

  revalidatePath("/admin/connector-requests");
  revalidatePath("/settings/connections");
  revalidatePath("/timesheet");
}
