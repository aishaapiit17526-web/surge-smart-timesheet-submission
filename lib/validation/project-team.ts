import { z } from "zod";
import { PROJECT_ROLES } from "@/lib/config/project-roles";
import { UNKNOWN_ROLE_ERROR } from "@/lib/project-team";

/*
 * Checks the shape of what the team page sends to the server. The team
 * rules themselves (same department, active, not already on the team, the
 * PM's row is locked) are checked by lib/project-team.ts against the
 * database.
 */

const BAD_REQUEST = "Something went wrong. Refresh the page and try again.";

const id = z
  .string({ error: BAD_REQUEST })
  .trim()
  .min(1, BAD_REQUEST)
  .max(64, BAD_REQUEST);

export const addMembersSchema = z.object({
  projectId: id,
  employeeIds: z
    .array(id, { error: BAD_REQUEST })
    .min(1, "Choose at least one person to add.")
    .max(200, BAD_REQUEST)
    // Each person once, even if the list was sent with repeats
    .transform((ids) => [...new Set(ids)]),
});

export const removeMemberSchema = z.object({
  projectId: id,
  employeeId: id,
});

export const setMemberRoleSchema = z.object({
  projectId: id,
  employeeId: id,
  // Any role from the list. Giving "Project Manager" to someone other than
  // the PM is refused by the team rules, with its own message.
  role: z.enum(PROJECT_ROLES, { error: UNKNOWN_ROLE_ERROR }),
});

export type AddMembersInput = z.infer<typeof addMembersSchema>;
export type RemoveMemberInput = z.infer<typeof removeMemberSchema>;
export type SetMemberRoleInput = z.infer<typeof setMemberRoleSchema>;

/** The first problem's message, for showing to the person */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? BAD_REQUEST;
}
