"use server";

import { revalidatePath } from "next/cache";
import { SystemRole } from "@/generated/prisma/enums";
import { requireRole } from "@/lib/permissions";
import {
  setJiraPersonAccess,
  type JiraAccessResult,
} from "@/server/connector-access";

/** IT admins only: switches Jira suggestions on or off for one person */
export async function toggleJiraAccess(
  projectId: string,
  employeeId: string,
  on: boolean,
): Promise<JiraAccessResult> {
  const reviewer = await requireRole(SystemRole.IT_ADMIN);
  if (
    typeof projectId !== "string" ||
    typeof employeeId !== "string" ||
    typeof on !== "boolean"
  ) {
    return { ok: false, error: "Something went wrong. Refresh the page." };
  }

  const result = await setJiraPersonAccess(reviewer, {
    projectId,
    employeeId,
    on,
  });
  if (result.ok) {
    revalidatePath("/admin/jira-access");
    revalidatePath("/settings/connections");
    revalidatePath("/timesheet");
  }
  return result;
}
