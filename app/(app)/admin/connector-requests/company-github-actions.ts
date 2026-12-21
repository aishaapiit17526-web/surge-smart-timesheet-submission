"use server";

import { revalidatePath } from "next/cache";
import { SystemRole } from "@/generated/prisma/enums";
import { redirect } from "next/navigation";
import {
  isGitHubConfigured,
  listAppInstallations,
  saveCompanyGitHub,
  uninstallGitHubApp,
} from "@/lib/connectors/github";
import { requireRole } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/**
 * IT admins only: removes the company GitHub connection and the app from the
 * company organisation on GitHub, so no commits are suggested until IT
 * connects again. Notes already saved on timesheets stay.
 */
export async function disconnectCompanyGitHub() {
  const employee = await requireRole(SystemRole.IT_ADMIN);

  const accounts = await prisma.connectorAccount.findMany({
    where: { connector: "GITHUB" },
    select: { externalAccountId: true },
  });
  for (const account of accounts) {
    try {
      await uninstallGitHubApp(account.externalAccountId);
    } catch {
      // Already removed on GitHub: removing it here is still right
    }
  }
  const removed = await prisma.connectorAccount.deleteMany({
    where: { connector: "GITHUB" },
  });
  if (removed.count > 0) {
    await prisma.auditLog.create({
      data: {
        actorId: employee.id,
        action: "CONNECTOR_DISCONNECTED",
        entityType: "ConnectorAccount",
        entityId: "GITHUB",
      },
    });
  }

  revalidatePath("/admin/connector-requests");
  revalidatePath("/timesheet");
}

/**
 * IT admins only: for when the app was installed straight on GitHub (so
 * GitHub never sent IT back here). Finds where our app is installed and
 * saves that as the company GitHub connection.
 */
export async function findCompanyGitHub() {
  const employee = await requireRole(SystemRole.IT_ADMIN);
  if (!isGitHubConfigured()) redirect("/admin/connector-requests?github=not-configured");

  let result = "failed";
  try {
    const installations = await listAppInstallations();
    if (installations.length === 0) {
      result = "not-installed";
    } else {
      await saveCompanyGitHub(employee.id, installations[0]);
      result = "connected";
    }
  } catch (error) {
    console.error(
      "[github] could not find the installation",
      error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : typeof error,
    );
  }
  revalidatePath("/admin/connector-requests");
  redirect(`/admin/connector-requests?github=${result}`);
}
