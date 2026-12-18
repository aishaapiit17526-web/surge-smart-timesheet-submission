/*
 * The fixed list of roles a person can have inside a project (F4).
 * ProjectAssignment.projectRole stores one of these labels, or null when the
 * project manager hasn't set it yet ("Role not set").
 */

/** Reserved for the project's own PM: nobody else can be given it */
export const PROJECT_MANAGER_ROLE = "Project Manager";

export const PROJECT_ROLES = [
  PROJECT_MANAGER_ROLE,
  "Tech Lead",
  "Frontend Developer",
  "Backend Developer",
  "Full-stack Developer",
  "QA Engineer",
  "UI/UX Designer",
  "Business Analyst",
  "DevOps Engineer",
] as const;

export type ProjectRole = (typeof PROJECT_ROLES)[number];

/** The roles a PM can pick for their team members, in list order */
export const ASSIGNABLE_PROJECT_ROLES: readonly ProjectRole[] =
  PROJECT_ROLES.filter((role) => role !== PROJECT_MANAGER_ROLE);

export function isProjectRole(value: unknown): value is ProjectRole {
  return (
    typeof value === "string" &&
    (PROJECT_ROLES as readonly string[]).includes(value)
  );
}
