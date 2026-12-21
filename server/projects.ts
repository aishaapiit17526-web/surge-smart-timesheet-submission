import { Prisma } from "@/generated/prisma/client";
import type { SystemRole } from "@/generated/prisma/enums";
import {
  buildTeam,
  describeOtherProjects,
  findPeopleWithoutProject,
  getAddMembersError,
  getLedDepartmentId,
  getMembersWithoutRole,
  getProjectPermissions,
  getRemoveMemberError,
  getRoleChangeError,
  PROJECT_AUDIT_ACTIONS,
  PROJECT_AUDIT_ENTITY,
  type ProjectPermissions,
  type ProjectViewer,
  type TeamMember,
} from "@/lib/project-team";
import { prisma } from "@/lib/prisma";
import { onProjectMembershipEnded } from "@/server/calendar/membership";

/*
 * Database code for project teams (F3 and F4).
 *
 * Every change re-checks, inside its own transaction, that the person making
 * it may do so on THIS project (Department Head of its department to add or
 * remove people, its PM to set roles), and writes an audit log entry in the
 * same transaction. Nothing here trusts what the page showed.
 */

type Db = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// The signed-in person
// ---------------------------------------------------------------------------

/** The signed-in employee as the team rules see them */
export async function getProjectViewer(employee: {
  id: string;
  systemRole: SystemRole;
  departmentId: string;
}): Promise<ProjectViewer> {
  if (employee.systemRole !== "DEPARTMENT_HEAD") {
    return { id: employee.id, ledDepartmentId: null };
  }

  const headOf = await prisma.department.findUnique({
    where: { headId: employee.id },
    select: { id: true },
  });
  return {
    id: employee.id,
    ledDepartmentId: getLedDepartmentId(employee, headOf?.id ?? null),
  };
}

export async function getDepartmentName(id: string): Promise<string | null> {
  const department = await prisma.department.findUnique({
    where: { id },
    select: { name: true },
  });
  return department?.name ?? null;
}

// ---------------------------------------------------------------------------
// Project cards
// ---------------------------------------------------------------------------

const TEAM_SELECT = {
  id: true,
  name: true,
  clientName: true,
  jiraProjectKey: true,
  createdAt: true,
  manager: { select: { id: true, fullName: true, jobTitle: true } },
  assignments: {
    select: {
      employeeId: true,
      projectRole: true,
      assignedAt: true,
      employee: { select: { fullName: true, jobTitle: true } },
    },
  },
} satisfies Prisma.ProjectSelect;

type TeamRow = Prisma.ProjectGetPayload<{ select: typeof TEAM_SELECT }>;

export interface ProjectCardData {
  id: string;
  name: string;
  clientName: string | null;
  jiraProjectKey: string | null;
  managerId: string;
  managerName: string;
  /** The PM first, then everyone else in the order they were added */
  members: { employeeId: string; fullName: string }[];
  /** Members (never the PM) whose project role isn't set yet */
  withoutRole: number;
}

function toCard(row: TeamRow): ProjectCardData {
  const team = buildTeam(row, row.assignments);
  return {
    id: row.id,
    name: row.name,
    clientName: row.clientName,
    jiraProjectKey: row.jiraProjectKey,
    managerId: row.manager.id,
    managerName: row.manager.fullName,
    members: team.map(({ employeeId, fullName }) => ({ employeeId, fullName })),
    withoutRole: getMembersWithoutRole(team).length,
  };
}

/** Every project in a department, by name (the Department Head's list) */
export async function listDepartmentProjects(
  departmentId: string,
): Promise<ProjectCardData[]> {
  const rows = await prisma.project.findMany({
    where: { departmentId },
    orderBy: { name: "asc" },
    select: TEAM_SELECT,
  });
  return rows.map(toCard);
}

/** The projects someone manages or is on, by name ("My projects") */
export async function listEmployeeProjects(
  employeeId: string,
): Promise<ProjectCardData[]> {
  const rows = await prisma.project.findMany({
    where: {
      OR: [
        { managerId: employeeId },
        { assignments: { some: { employeeId } } },
      ],
    },
    orderBy: { name: "asc" },
    select: TEAM_SELECT,
  });
  return rows.map(toCard);
}

/**
 * Active people in a department who aren't on any project, by name. Leaves
 * out `viewerId` (the Department Head looking at the list).
 */
export async function listPeopleWithoutProject(
  departmentId: string,
  viewerId: string,
): Promise<{ id: string; fullName: string }[]> {
  const people = await prisma.employeeProfile.findMany({
    where: { departmentId, isActive: true },
    select: {
      id: true,
      fullName: true,
      isActive: true,
      _count: { select: { assignments: true, managedProjects: true } },
    },
  });

  return findPeopleWithoutProject(
    people.map((person) => ({
      id: person.id,
      fullName: person.fullName,
      isActive: person.isActive,
      projectCount: person._count.assignments + person._count.managedProjects,
    })),
    viewerId,
  ).map(({ id, fullName }) => ({ id, fullName }));
}

// ---------------------------------------------------------------------------
// One project's team
// ---------------------------------------------------------------------------

export interface ProjectTeam {
  id: string;
  name: string;
  clientName: string | null;
  jiraProjectKey: string | null;
  departmentId: string;
  departmentName: string;
  manager: { id: string; fullName: string };
  members: TeamMember[];
}

export async function getProjectTeam(
  projectId: string,
): Promise<ProjectTeam | null> {
  const row = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      ...TEAM_SELECT,
      departmentId: true,
      department: { select: { name: true } },
    },
  });
  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    clientName: row.clientName,
    jiraProjectKey: row.jiraProjectKey,
    departmentId: row.departmentId,
    departmentName: row.department.name,
    manager: { id: row.manager.id, fullName: row.manager.fullName },
    members: buildTeam(row, row.assignments),
  };
}

/** What `viewer` may do on this team */
export function getTeamPermissions(
  viewer: ProjectViewer,
  team: ProjectTeam,
): ProjectPermissions {
  return getProjectPermissions(viewer, {
    departmentId: team.departmentId,
    managerId: team.manager.id,
    memberIds: team.members.map((member) => member.employeeId),
  });
}

export interface AddPeopleCandidate {
  id: string;
  fullName: string;
  jobTitle: string;
  /** e.g. "PM of FitPulse" or "On FitPulse", or null */
  otherProjects: string | null;
}

/** Active people in the project's department who aren't on this team yet */
export async function listAddPeopleCandidates(
  team: ProjectTeam,
): Promise<AddPeopleCandidate[]> {
  const people = await prisma.employeeProfile.findMany({
    where: {
      departmentId: team.departmentId,
      isActive: true,
      id: { notIn: team.members.map((member) => member.employeeId) },
    },
    orderBy: { fullName: "asc" },
    select: {
      id: true,
      fullName: true,
      jobTitle: true,
      managedProjects: { select: { name: true }, orderBy: { name: "asc" } },
      assignments: {
        select: { project: { select: { name: true } } },
        orderBy: { assignedAt: "asc" },
      },
    },
  });

  return people.map((person) => ({
    id: person.id,
    fullName: person.fullName,
    jobTitle: person.jobTitle,
    otherProjects: describeOtherProjects(
      person.managedProjects.map((project) => project.name),
      person.assignments.map((assignment) => assignment.project.name),
    ),
  }));
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

export type TeamChangeResult = { ok: true } | { ok: false; error: string };

const PROJECT_NOT_FOUND =
  "This project couldn't be found. Refresh the page and try again.";
const NOT_ALLOWED = "You don't have permission to change this team.";
const NOT_ON_TEAM =
  "This person isn't on the team any more. Refresh the page to see the latest team.";
const ADDED_AT_SAME_TIME =
  "Someone on this list was just added by someone else. Refresh the page and try again.";

/** The project as it is now, and what `viewer` may do on it */
async function loadForChange(db: Db, viewer: ProjectViewer, projectId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      departmentId: true,
      managerId: true,
      department: { select: { name: true } },
      assignments: { select: { employeeId: true } },
    },
  });
  if (!project) return null;

  const memberIds = project.assignments.map(
    (assignment) => assignment.employeeId,
  );
  const permissions = getProjectPermissions(viewer, {
    departmentId: project.departmentId,
    managerId: project.managerId,
    memberIds,
  });
  return { project, memberIds, permissions };
}

function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/**
 * Department Head only: adds people to the team with their role not set
 * (the PM sets it). One audit entry per person added.
 */
export async function addProjectMembers(
  viewer: ProjectViewer,
  projectId: string,
  employeeIds: readonly string[],
): Promise<TeamChangeResult> {
  try {
    return await prisma.$transaction(async (tx): Promise<TeamChangeResult> => {
      const current = await loadForChange(tx, viewer, projectId);
      if (!current) return { ok: false, error: PROJECT_NOT_FOUND };
      if (!current.permissions.canAddRemove) {
        return { ok: false, error: NOT_ALLOWED };
      }

      const { project } = current;
      const people = await tx.employeeProfile.findMany({
        where: { id: { in: [...employeeIds] } },
        select: {
          id: true,
          fullName: true,
          departmentId: true,
          isActive: true,
        },
      });

      const error = getAddMembersError(
        {
          departmentId: project.departmentId,
          departmentName: project.department.name,
          managerId: project.managerId,
          memberIds: current.memberIds,
        },
        employeeIds,
        people,
      );
      if (error) return { ok: false, error };

      await tx.projectAssignment.createMany({
        data: people.map((person) => ({
          projectId: project.id,
          employeeId: person.id,
          assignedById: viewer.id,
        })),
      });

      await tx.auditLog.createMany({
        data: people.map((person) => ({
          actorId: viewer.id,
          action: PROJECT_AUDIT_ACTIONS.memberAdded,
          entityType: PROJECT_AUDIT_ENTITY,
          entityId: project.id,
          details: {
            projectName: project.name,
            employeeId: person.id,
            employeeName: person.fullName,
          },
        })),
      });

      return { ok: true };
    });
  } catch (error) {
    // Two people added the same person at the same moment
    if (isUniqueConflict(error))
      return { ok: false, error: ADDED_AT_SAME_TIME };
    throw error;
  }
}

/**
 * Department Head only: takes someone off the team. Their logged hours are
 * kept (time entries belong to the project, not the assignment). The PM can
 * never be removed.
 */
export async function removeProjectMember(
  viewer: ProjectViewer,
  projectId: string,
  employeeId: string,
): Promise<TeamChangeResult> {
  return prisma.$transaction(async (tx): Promise<TeamChangeResult> => {
    const current = await loadForChange(tx, viewer, projectId);
    if (!current) return { ok: false, error: PROJECT_NOT_FOUND };
    if (!current.permissions.canAddRemove) {
      return { ok: false, error: NOT_ALLOWED };
    }

    const { project } = current;
    const blocked = getRemoveMemberError(project, employeeId);
    if (blocked) return { ok: false, error: blocked };

    const assignment = await tx.projectAssignment.findUnique({
      where: { projectId_employeeId: { projectId: project.id, employeeId } },
      select: {
        id: true,
        projectRole: true,
        employee: { select: { fullName: true } },
      },
    });
    if (!assignment) return { ok: false, error: NOT_ON_TEAM };

    await tx.projectAssignment.delete({ where: { id: assignment.id } });
    // Same transaction: their upcoming project commitments go with the membership
    await onProjectMembershipEnded(
      { projectId: project.id, employeeId, actorId: viewer.id },
      tx,
    );

    await tx.auditLog.create({
      data: {
        actorId: viewer.id,
        action: PROJECT_AUDIT_ACTIONS.memberRemoved,
        entityType: PROJECT_AUDIT_ENTITY,
        entityId: project.id,
        details: {
          projectName: project.name,
          employeeId,
          employeeName: assignment.employee.fullName,
          projectRole: assignment.projectRole,
        },
      },
    });

    return { ok: true };
  });
}

/**
 * The project's PM only: sets a member's project role. The PM's own role
 * can't change, and nobody else can be given "Project Manager".
 */
export async function setProjectMemberRole(
  viewer: ProjectViewer,
  projectId: string,
  employeeId: string,
  role: string,
): Promise<TeamChangeResult> {
  return prisma.$transaction(async (tx): Promise<TeamChangeResult> => {
    const current = await loadForChange(tx, viewer, projectId);
    if (!current) return { ok: false, error: PROJECT_NOT_FOUND };
    if (!current.permissions.canSetRoles) {
      return { ok: false, error: NOT_ALLOWED };
    }

    const { project } = current;
    const blocked = getRoleChangeError(project, employeeId, role);
    if (blocked) return { ok: false, error: blocked };

    const assignment = await tx.projectAssignment.findUnique({
      where: { projectId_employeeId: { projectId: project.id, employeeId } },
      select: {
        id: true,
        projectRole: true,
        employee: { select: { fullName: true } },
      },
    });
    if (!assignment) return { ok: false, error: NOT_ON_TEAM };

    // Already that role: nothing to change or record
    if (assignment.projectRole === role) return { ok: true };

    await tx.projectAssignment.update({
      where: { id: assignment.id },
      data: { projectRole: role, roleSetAt: new Date() },
    });

    await tx.auditLog.create({
      data: {
        actorId: viewer.id,
        action: PROJECT_AUDIT_ACTIONS.roleChanged,
        entityType: PROJECT_AUDIT_ENTITY,
        entityId: project.id,
        details: {
          projectName: project.name,
          employeeId,
          employeeName: assignment.employee.fullName,
          from: assignment.projectRole,
          to: role,
        },
      },
    });

    return { ok: true };
  });
}
