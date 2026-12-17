/*
 * Calendar authorisation rules (pure, no database).
 * Authority comes from records, never from SystemRole alone:
 *  - Project Manager  = Project.managerId of an ACTIVE project (per project)
 *  - Department Head  = Department.headId (per department)
 *  - Company authority = an active CalendarCompanyGrant
 * Department Head Option A: a DH manages commitments of active projects in
 * their department, may assign that project's PM (any department) and project
 * members from their own department. A commitment with any other participant
 * is read-only for the DH unless the DH is also that project's PM.
 * The server loads an ActorContext per request and must call these checks
 * before every protected operation.
 */

export type Category = "COMPANY" | "DEPARTMENT" | "PROJECT" | "PERSONAL";
export const CATEGORIES: readonly Category[] = [
  "COMPANY",
  "DEPARTMENT",
  "PROJECT",
  "PERSONAL",
];

export interface ActorContext {
  employeeId: string;
  departmentId: string;
  isActive: boolean;
  /** Active projects where Project.managerId = actor */
  managedProjectIds: readonly string[];
  /** Department.headId = actor (schema allows one) */
  headedDepartmentId: string | null;
  /** Active projects belonging to the headed department */
  headedDeptProjectIds: readonly string[];
  /** ProjectAssignment rows of the actor */
  memberProjectIds: readonly string[];
  hasCompanyAuthority: boolean;
}

export interface ProjectFacts {
  id: string;
  departmentId: string;
  managerId: string;
  isActive: boolean;
}

/** Facts about an existing commitment needed for permission checks. */
export interface CommitmentFacts {
  category: Category;
  projectId: string | null;
  departmentId: string | null;
  createdById: string;
  /** Current (not removed) participants with their department. */
  participants: readonly { employeeId: string; departmentId: string }[];
  project?: ProjectFacts | null;
}

export type Denial =
  | "inactive"
  | "not_authorised"
  | "read_only_out_of_scope"
  | "personal_owner_only";

export type Decision = { allowed: true } | { allowed: false; reason: Denial };

const ALLOW: Decision = { allowed: true };
const deny = (reason: Denial): Decision => ({ allowed: false, reason });

export function isProjectManagerOf(
  actor: ActorContext,
  projectId: string | null,
) {
  return !!projectId && actor.managedProjectIds.includes(projectId);
}

export function isHeadOfProjectDept(
  actor: ActorContext,
  projectId: string | null,
) {
  return !!projectId && actor.headedDeptProjectIds.includes(projectId);
}

/** Whether the actor may create in this category for this scope. */
export function canCreate(
  actor: ActorContext,
  category: Category,
  scopeId: string | null,
): Decision {
  if (!actor.isActive) return deny("inactive");
  switch (category) {
    case "PERSONAL":
      return ALLOW;
    case "PROJECT":
      return isProjectManagerOf(actor, scopeId) ||
        isHeadOfProjectDept(actor, scopeId)
        ? ALLOW
        : deny("not_authorised");
    case "DEPARTMENT":
      return scopeId && actor.headedDepartmentId === scopeId
        ? ALLOW
        : deny("not_authorised");
    case "COMPANY":
      return actor.hasCompanyAuthority ? ALLOW : deny("not_authorised");
  }
}

/** Scopes the actor may create in, per category (drives the Add button and form). */
export function creatableScopes(actor: ActorContext) {
  if (!actor.isActive) {
    return { PERSONAL: false, PROJECT: [], DEPARTMENT: [], COMPANY: false };
  }
  const projects = [
    ...new Set([...actor.managedProjectIds, ...actor.headedDeptProjectIds]),
  ];
  return {
    PERSONAL: true,
    PROJECT: projects,
    DEPARTMENT: actor.headedDepartmentId ? [actor.headedDepartmentId] : [],
    COMPANY: actor.hasCompanyAuthority,
  };
}

/**
 * Add Commitment button: hidden for "All", and for any category the actor
 * cannot create in from the current viewing scope.
 */
export function showAddButton(
  actor: ActorContext,
  filter: Category | "ALL",
  viewing: {
    kind: "me" | "project" | "department" | "organisation" | "employee";
    id?: string;
  },
): boolean {
  if (filter === "ALL" || !actor.isActive) return false;
  const scopes = creatableScopes(actor);
  switch (filter) {
    case "PERSONAL":
      return viewing.kind === "me";
    case "PROJECT":
      if (viewing.kind === "project")
        return scopes.PROJECT.includes(viewing.id ?? "");
      return viewing.kind === "me" && scopes.PROJECT.length > 0;
    case "DEPARTMENT":
      if (viewing.kind === "department")
        return scopes.DEPARTMENT.includes(viewing.id ?? "");
      return viewing.kind === "me" && scopes.DEPARTMENT.length > 0;
    case "COMPANY":
      return (
        scopes.COMPANY &&
        (viewing.kind === "me" || viewing.kind === "organisation")
      );
  }
}

/**
 * Who may be assigned under Option A when the actor is a DH but not the PM:
 * the project's PM, plus project members in the DH's own department.
 */
export function dhMayAssign(
  actor: ActorContext,
  project: ProjectFacts,
  employee: { employeeId: string; departmentId: string },
): boolean {
  if (employee.employeeId === project.managerId) return true;
  return employee.departmentId === actor.headedDepartmentId;
}

/** Edit, reschedule, cancel, change shared reminders, change participants. */
export function canManage(actor: ActorContext, c: CommitmentFacts): Decision {
  if (!actor.isActive) return deny("inactive");
  switch (c.category) {
    case "PERSONAL":
      return c.createdById === actor.employeeId
        ? ALLOW
        : deny("personal_owner_only");
    case "COMPANY":
      return actor.hasCompanyAuthority ? ALLOW : deny("not_authorised");
    case "DEPARTMENT":
      return c.departmentId && actor.headedDepartmentId === c.departmentId
        ? ALLOW
        : deny("not_authorised");
    case "PROJECT": {
      if (isProjectManagerOf(actor, c.projectId)) return ALLOW;
      if (!isHeadOfProjectDept(actor, c.projectId) || !c.project) {
        return deny("not_authorised");
      }
      const outOfScope = c.participants.some(
        (p) =>
          p.employeeId !== actor.employeeId &&
          !dhMayAssign(actor, c.project!, p),
      );
      return outOfScope ? deny("read_only_out_of_scope") : ALLOW;
    }
  }
}

/**
 * Whether a viewer may see the details of a commitment (otherwise it is shown
 * as Busy, or not at all). Least privilege: participants always; managers only
 * within their own authority. Personal details are only ever the owner's.
 */
export function canViewDetails(
  viewer: ActorContext,
  c: Pick<
    CommitmentFacts,
    "category" | "projectId" | "departmentId" | "createdById"
  >,
  viewerIsParticipant: boolean,
): boolean {
  if (c.category === "PERSONAL") return c.createdById === viewer.employeeId;
  if (viewerIsParticipant) return true;
  switch (c.category) {
    case "COMPANY":
      return viewer.hasCompanyAuthority;
    case "DEPARTMENT":
      return (
        !!c.departmentId &&
        (viewer.headedDepartmentId === c.departmentId ||
          viewer.departmentId === c.departmentId)
      );
    case "PROJECT":
      return (
        !!c.projectId &&
        (viewer.managedProjectIds.includes(c.projectId) ||
          viewer.headedDeptProjectIds.includes(c.projectId) ||
          viewer.memberProjectIds.includes(c.projectId))
      );
  }
}

export function denialMessage(reason: Denial): string {
  switch (reason) {
    case "inactive":
      return "Your employee record is inactive.";
    case "personal_owner_only":
      return "Only the owner can change a personal commitment.";
    case "read_only_out_of_scope":
      return "This commitment includes people outside your department, so it is read-only for you. Ask the project manager to make changes.";
    case "not_authorised":
      return "You are not authorised to manage this commitment.";
  }
}
