"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/permissions";
import {
  requestAccessSchema,
  toFormErrors,
  type ConnectorFormResult,
} from "@/lib/validation/connectors";
import { createConnectorRequest } from "@/server/connectors";
import { getProjectViewer } from "@/server/projects";

/**
 * The project's PM asks IT for read-only access to the project's Jira
 * project or GitHub repository. Who is signed in, and whether they are THIS
 * project's PM, is worked out again here and inside the transaction
 * (server/connectors.ts); what the page showed is never trusted.
 */
export async function requestAccessAction(input: {
  projectId: string;
  connector: string;
  target: string;
  reason: string;
}): Promise<ConnectorFormResult> {
  const employee = await requireEmployee();
  const parsed = requestAccessSchema.safeParse(input);
  if (!parsed.success) return toFormErrors(parsed.error);

  const viewer = await getProjectViewer(employee);
  const result = await createConnectorRequest(viewer, parsed.data);

  if (result.ok) {
    revalidatePath(`/projects/${parsed.data.projectId}/connections`);
    // The IT admin's list and the pending count in their menu
    revalidatePath("/admin/connector-requests");
  }
  return result;
}
