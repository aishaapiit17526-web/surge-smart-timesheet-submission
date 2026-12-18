import type { SystemRole } from "@/generated/prisma/enums";
import {
  isProjectRole,
  PROJECT_MANAGER_ROLE,
} from "@/lib/config/project-roles";
import { COMPANY_TIME_ZONE } from "@/lib/employees";

/*
 * Rules and wording for project teams (F3: the Department Head adds and
 * removes people; F4: the project manager sets each person's project role).
 * Plain functions with no database access, so the server, the pages and the
 * tests all use the same rules.
 */

// ---------------------------------------------------------------------------
// Who can do what
// ---------------------------------------------------------------------------

export interface ProjectViewer {
  id: string;
  /** The department this person leads as Department Head, or null */
  ledDepartmentId: string | null;
}

export interface ProjectAccessInfo {
  departmentId: string;
  managerId: string;
  /** Everyone with an assignment on the project */
  memberIds: readonly string[];
}

export interface ProjectPermissions {
  /** Department Head of the project's department: add and remove people */
  canAddRemove: boolean;
  /** The project's own PM: set each member's project role */
  canSetRoles: boolean;
  /** Anyone above, or a team member (read-only) */
  canView: boolean;
}

/**
 * The department a Department Head leads: the one they are set as head of,
 * or else their own department. Null for everyone else.
 */
export function getLedDepartmentId(
  employee: { systemRole: SystemRole; departmentId: string },
  headOfDepartmentId: string | null,
): string | null {
  if (employee.systemRole !== "DEPARTMENT_HEAD") return null;
  return headOfDepartmentId ?? employee.departmentId;
}

/**
 * What `viewer` may do on `project`. Someone who is both the Department Head
 * and the PM gets both sets of controls.
 */
export function getProjectPermissions(
  viewer: ProjectViewer,
  project: ProjectAccessInfo,
): ProjectPermissions {
  const isHead =
    viewer.ledDepartmentId !== null &&
    viewer.ledDepartmentId === project.departmentId;
  const isManager = viewer.id === project.managerId;
  const isMember = project.memberIds.includes(viewer.id);

  return {
    canAddRemove: isHead,
    canSetRoles: isManager,
    canView: isHead || isManager || isMember,
  };
}

// ---------------------------------------------------------------------------
// The team list
// ---------------------------------------------------------------------------

export interface TeamMember {
  employeeId: string;
  fullName: string;
  jobTitle: string;
  /** Null means "Role not set". Always "Project Manager" for the PM. */
  projectRole: string | null;
  assignedAt: Date;
  /** The project's PM: can't be removed, and their role can't change */
  isManager: boolean;
}

interface PersonSummary {
  id: string;
  fullName: string;
  jobTitle: string;
}

export interface TeamAssignment {
  employeeId: string;
  projectRole: string | null;
  assignedAt: Date;
  employee: Omit<PersonSummary, "id">;
}

/**
 * The PM first (always shown with the Project Manager role, even if their
 * assignment is missing), then everyone else in the order they were added.
 */
export function buildTeam(
  project: { manager: PersonSummary; createdAt: Date },
  assignments: readonly TeamAssignment[],
): TeamMember[] {
  const { manager } = project;
  const managerAssignment = assignments.find(
    (assignment) => assignment.employeeId === manager.id,
  );

  const others = assignments
    .filter((assignment) => assignment.employeeId !== manager.id)
    .map((assignment): TeamMember => ({
      employeeId: assignment.employeeId,
      fullName: assignment.employee.fullName,
      jobTitle: assignment.employee.jobTitle,
      projectRole: assignment.projectRole,
      assignedAt: assignment.assignedAt,
      isManager: false,
    }))
    .sort(
      (a, b) =>
        a.assignedAt.getTime() - b.assignedAt.getTime() ||
        a.fullName.localeCompare(b.fullName),
    );

  return [
    {
      employeeId: manager.id,
      fullName: manager.fullName,
      jobTitle: manager.jobTitle,
      projectRole: PROJECT_MANAGER_ROLE,
      assignedAt: managerAssignment?.assignedAt ?? project.createdAt,
      isManager: true,
    },
    ...others,
  ];
}

/** Members whose project role hasn't been set yet (never the PM) */
export function getMembersWithoutRole(
  members: readonly TeamMember[],
): TeamMember[] {
  return members.filter(
    (member) => !member.isManager && member.projectRole === null,
  );
}

// ---------------------------------------------------------------------------
// Rules checked on the server before every change
// ---------------------------------------------------------------------------

export interface AddMembersProject {
  departmentId: string;
  departmentName: string;
  managerId: string;
  memberIds: readonly string[];
}

export interface AddMemberCandidate {
  id: string;
  fullName: string;
  departmentId: string;
  isActive: boolean;
}

/**
 * Why these people can't be added, or null when they all can. Only active
 * people from the project's own department who aren't on the team yet.
 * People can be on more than one project.
 */
export function getAddMembersError(
  project: AddMembersProject,
  employeeIds: readonly string[],
  people: readonly AddMemberCandidate[],
): string | null {
  if (employeeIds.length === 0) return "Choose at least one person to add.";

  const byId = new Map(people.map((person) => [person.id, person]));

  for (const id of employeeIds) {
    const person = byId.get(id);
    if (!person) {
      return "One of these people couldn't be found. Refresh the page and try again.";
    }
    if (id === project.managerId || project.memberIds.includes(id)) {
      return `${person.fullName} is already on this team.`;
    }
    if (person.departmentId !== project.departmentId) {
      return `${person.fullName} isn't in ${project.departmentName}, so they can't join this project.`;
    }
    if (!person.isActive) {
      return `${person.fullName} has been deactivated, so they can't be added.`;
    }
  }

  return null;
}

export const REMOVE_MANAGER_ERROR =
  "The project manager can't be removed from the team.";
export const CHANGE_MANAGER_ROLE_ERROR =
  "The project manager's role is always Project Manager and can't be changed.";
export const RESERVED_ROLE_ERROR =
  "Only the project's own PM can have the Project Manager role.";
export const UNKNOWN_ROLE_ERROR = "Choose a role from the list.";

/** Why this person can't be removed, or null */
export function getRemoveMemberError(
  project: { managerId: string },
  employeeId: string,
): string | null {
  return employeeId === project.managerId ? REMOVE_MANAGER_ERROR : null;
}

/** Why this person can't be given `role`, or null */
export function getRoleChangeError(
  project: { managerId: string },
  employeeId: string,
  role: string,
): string | null {
  if (employeeId === project.managerId) return CHANGE_MANAGER_ROLE_ERROR;
  if (!isProjectRole(role)) return UNKNOWN_ROLE_ERROR;
  if (role === PROJECT_MANAGER_ROLE) return RESERVED_ROLE_ERROR;
  return null;
}

// ---------------------------------------------------------------------------
// People who aren't on any project
// ---------------------------------------------------------------------------

/**
 * Active people with no project at all, by name. The Department Head
 * looking at the list (`viewerId`) is left out: they lead the department
 * rather than wait to be added to a team.
 */
export function findPeopleWithoutProject<
  T extends {
    id: string;
    fullName: string;
    isActive: boolean;
    projectCount: number;
  },
>(people: readonly T[], viewerId?: string): T[] {
  return people
    .filter(
      (person) =>
        person.isActive && person.projectCount === 0 && person.id !== viewerId,
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export const PROJECT_AUDIT_ENTITY = "Project";

export const PROJECT_AUDIT_ACTIONS = {
  memberAdded: "PROJECT_MEMBER_ADDED",
  memberRemoved: "PROJECT_MEMBER_REMOVED",
  roleChanged: "PROJECT_ROLE_CHANGED",
} as const;

// ---------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------

/** "1 person", "4 people" */
export function formatPeopleCount(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

/** "Add 1 person", "Add 2 people", or "Add people" when nobody is chosen */
export function formatAddButtonLabel(count: number): string {
  return count === 0 ? "Add people" : `Add ${formatPeopleCount(count)}`;
}

/** "A", "A and B", "A, B and C" */
export function formatNameList(names: readonly string[]): string {
  return new Intl.ListFormat("en-GB", {
    style: "long",
    type: "conjunction",
  }).format(names);
}

/** The line at the bottom of a project card */
export function describeRoleStatus(withoutRole: number): string {
  if (withoutRole === 0) return "Everyone has a role";
  return withoutRole === 1
    ? "1 person has no role yet"
    : `${withoutRole} people have no role yet`;
}

/** The callout on the Department Head's Projects page, or null to hide it */
export function describePeopleWithoutProject(
  names: readonly string[],
  departmentName: string,
): { title: string; detail: string } | null {
  if (names.length === 0) return null;

  const title =
    names.length === 1
      ? `1 person in ${departmentName} isn't on any project`
      : `${names.length} people in ${departmentName} aren't on any project`;

  return {
    title,
    detail: `${formatNameList(names)} can't log project time until you add them to a team.`,
  };
}

/**
 * The PM's banner: "<name> was added today and needs a role." for one
 * person ("name" is shown in bold), or "3 people need a role.". Null when
 * everyone has a role.
 */
export function describeMissingRoles(
  withoutRole: readonly Pick<TeamMember, "fullName" | "assignedAt">[],
  now: Date = new Date(),
): { name: string | null; text: string } | null {
  if (withoutRole.length === 0) return null;
  if (withoutRole.length > 1) {
    return { name: null, text: `${withoutRole.length} people need a role.` };
  }

  const [person] = withoutRole;
  return {
    name: person.fullName,
    text: ` was added ${formatAddedPhrase(person.assignedAt, now)} and needs a role.`,
  };
}

/**
 * Where else someone in the Add people list already works, e.g.
 * "PM of FitPulse", "On FitPulse", "On FitPulse and 1 more". Null when
 * they aren't on any project.
 */
export function describeOtherProjects(
  managed: readonly string[],
  memberOf: readonly string[],
): string | null {
  const all = new Set([...managed, ...memberOf]);
  if (all.size === 0) return null;

  const first =
    managed.length > 0 ? `PM of ${managed[0]}` : `On ${memberOf[0]}`;
  return all.size === 1 ? first : `${first} and ${all.size - 1} more`;
}

// ---------------------------------------------------------------------------
// Dates, in the company's time zone
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

function dayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: COMPANY_TIME_ZONE,
  }).format(date);
}

function shortDate(date: Date, now: Date): string {
  const sameYear = dayKey(date).slice(0, 4) === dayKey(now).slice(0, 4);
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone: COMPANY_TIME_ZONE,
  }).format(date);
}

/** The "Added" column: "Today", "Yesterday", "12 Nov" or "12 Nov 2025" */
export function formatAddedDate(date: Date, now: Date = new Date()): string {
  const day = dayKey(date);
  if (day === dayKey(now)) return "Today";
  if (day === dayKey(new Date(now.getTime() - DAY_MS))) return "Yesterday";
  return shortDate(date, now);
}

/** For a sentence: "today", "yesterday" or "on 12 Nov" */
export function formatAddedPhrase(date: Date, now: Date = new Date()): string {
  const label = formatAddedDate(date, now);
  if (label === "Today" || label === "Yesterday") return label.toLowerCase();
  return `on ${label}`;
}
