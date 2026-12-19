"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/permissions";
import {
  rejectRequestSchema,
  reviewRequestSchema,
} from "@/lib/validation/connectors";
import {
  approveConnectorRequest,
  rejectConnectorRequest,
  type ReviewResult,
} from "@/server/connectors";

/*
 * IT admins approve or reject a project's connector request. The role is
 * checked again in server/connectors.ts, and a request is only changed
 * while it is still pending, so a second click (or a second IT admin) gets
 * "This request was already handled." instead of changing it twice.
 */

export type ReviewActionResult =
  | { ok: true; message: string }
  | { ok: false; error?: string; reasonError?: string };

const BAD_REQUEST = "Something went wrong. Refresh the page and try again.";

/** This list, its counts, the menu badge and the project's Connections tab */
function refreshPages(projectId: string | undefined) {
  revalidatePath("/admin/connector-requests");
  if (projectId) revalidatePath(`/projects/${projectId}/connections`);
}

function toActionResult(result: ReviewResult): ReviewActionResult {
  refreshPages(result.projectId);
  return result.ok
    ? { ok: true, message: result.message }
    : { ok: false, error: result.error };
}

export async function approveRequestAction(
  requestId: string,
): Promise<ReviewActionResult> {
  const employee = await requireEmployee();
  const parsed = reviewRequestSchema.safeParse({ requestId });
  if (!parsed.success) return { ok: false, error: BAD_REQUEST };

  return toActionResult(
    await approveConnectorRequest(employee, parsed.data.requestId),
  );
}

export async function rejectRequestAction(
  requestId: string,
  reason: string,
): Promise<ReviewActionResult> {
  const employee = await requireEmployee();
  const parsed = rejectRequestSchema.safeParse({ requestId, reason });
  if (!parsed.success) {
    const reasonIssue = parsed.error.issues.find(
      (issue) => issue.path[0] === "reason",
    );
    return reasonIssue
      ? { ok: false, reasonError: reasonIssue.message }
      : { ok: false, error: BAD_REQUEST };
  }

  return toActionResult(
    await rejectConnectorRequest(
      employee,
      parsed.data.requestId,
      parsed.data.reason,
    ),
  );
}
