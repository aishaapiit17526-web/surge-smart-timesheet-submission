"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/**
 * Forgets the signed-in employee's Jira connection: their saved (encrypted)
 * tokens are removed, so the app can't read their Jira any more. Time they
 * already logged from Jira stays in their timesheets.
 */
export async function disconnectJira() {
  const employee = await requireEmployee();

  const removed = await prisma.connectorAccount.deleteMany({
    where: { employeeId: employee.id, connector: "JIRA" },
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

  revalidatePath("/settings/connections");
  revalidatePath("/timesheet");
}
