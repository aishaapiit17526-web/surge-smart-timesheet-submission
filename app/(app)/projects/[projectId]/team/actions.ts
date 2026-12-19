"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/permissions";
import {
  addMembersSchema,
  firstIssue,
  removeMemberSchema,
  setMemberRoleSchema,
} from "@/lib/validation/project-team";
import {
  addProjectMembers,
  getProjectViewer,
  removeProjectMember,
  setProjectMemberRole,
  type TeamChangeResult,
} from "@/server/projects";

/*
 * Every action works out again who is signed in and what they may do on
 * THIS project (server/projects.ts checks it inside the transaction). The
 * buttons the page shows are never trusted on their own.
 */

/** The team page, both project lists and their counts show the change */
function refreshProjectPages(projectId: string) {
  revalidatePath(`/projects/${projectId}/team`);
  // The Connections tab shows the same project details
  revalidatePath(`/projects/${projectId}/connections`);
  revalidatePath("/projects");
  revalidatePath("/department/projects");
}

/** Department Head: adds people with their role not set */
export async function addMembersAction(
  projectId: string,
  employeeIds: string[],
): Promise<TeamChangeResult> {
  const employee = await requireEmployee();
  const parsed = addMembersSchema.safeParse({ projectId, employeeIds });
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

  const viewer = await getProjectViewer(employee);
  const result = await addProjectMembers(
    viewer,
    parsed.data.projectId,
    parsed.data.employeeIds,
  );
  if (result.ok) refreshProjectPages(parsed.data.projectId);
  return result;
}

/** Department Head: takes someone (never the PM) off the team */
export async function removeMemberAction(
  projectId: string,
  employeeId: string,
): Promise<TeamChangeResult> {
  const employee = await requireEmployee();
  const parsed = removeMemberSchema.safeParse({ projectId, employeeId });
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

  const viewer = await getProjectViewer(employee);
  const result = await removeProjectMember(
    viewer,
    parsed.data.projectId,
    parsed.data.employeeId,
  );
  if (result.ok) refreshProjectPages(parsed.data.projectId);
  return result;
}

/** The project's PM: sets a member's project role, saved straight away */
export async function setMemberRoleAction(
  projectId: string,
  employeeId: string,
  role: string,
): Promise<TeamChangeResult> {
  const employee = await requireEmployee();
  const parsed = setMemberRoleSchema.safeParse({ projectId, employeeId, role });
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) };

  const viewer = await getProjectViewer(employee);
  const result = await setProjectMemberRole(
    viewer,
    parsed.data.projectId,
    parsed.data.employeeId,
    parsed.data.role,
  );
  if (result.ok) refreshProjectPages(parsed.data.projectId);
  return result;
}
