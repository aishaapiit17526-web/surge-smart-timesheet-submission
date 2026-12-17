// Server-only. Eligibility and membership checks against CURRENT records.
import { prisma } from "@/lib/prisma";
import {
  dhMayAssign,
  isProjectManagerOf,
  type Category,
} from "@/lib/calendar/permissions";
import type { Actor, Tx } from "./core";

export interface EligiblePerson {
  id: string;
  fullName: string;
  jobTitle: string;
  departmentId: string;
  projectRole: string | null;
}

const personSelect = {
  id: true,
  fullName: true,
  jobTitle: true,
  departmentId: true,
} as const;

/**
 * Active employees the actor may assign in this scope.
 * Project: PM sees all project members + PM; a DH (Option A) sees the PM and
 * members from their own department. Department: its active employees.
 * Company: all active employees.
 */
export async function eligiblePeople(
  actor: Actor,
  category: Category,
  scopeId: string | null,
  db: Tx | typeof prisma = prisma,
): Promise<EligiblePerson[]> {
  if (category === "PROJECT" && scopeId) {
    const project = await db.project.findUnique({
      where: { id: scopeId },
      select: {
        id: true,
        departmentId: true,
        managerId: true,
        isActive: true,
        manager: { select: { ...personSelect, isActive: true } },
        assignments: {
          where: { employee: { isActive: true } },
          select: { projectRole: true, employee: { select: personSelect } },
        },
      },
    });
    if (!project || !project.isActive) return [];
    const people: EligiblePerson[] = project.assignments.map((a) => ({
      ...a.employee,
      projectRole: a.projectRole,
    }));
    if (
      project.manager.isActive &&
      !people.some((p) => p.id === project.managerId)
    ) {
      const { id, fullName, jobTitle, departmentId } = project.manager;
      people.push({
        id,
        fullName,
        jobTitle,
        departmentId,
        projectRole: "Project Manager",
      });
    }
    people.sort((a, b) => a.fullName.localeCompare(b.fullName));
    if (isProjectManagerOf(actor, project.id)) return people;
    return people.filter((p) =>
      dhMayAssign(actor, project, {
        employeeId: p.id,
        departmentId: p.departmentId,
      }),
    );
  }
  if (category === "DEPARTMENT" && scopeId) {
    const people = await db.employeeProfile.findMany({
      where: { departmentId: scopeId, isActive: true },
      select: personSelect,
      orderBy: { fullName: "asc" },
    });
    return people.map((p) => ({ ...p, projectRole: null }));
  }
  if (category === "COMPANY") {
    const people = await db.employeeProfile.findMany({
      where: { isActive: true },
      select: personSelect,
      orderBy: { fullName: "asc" },
    });
    return people.map((p) => ({ ...p, projectRole: null }));
  }
  return [];
}

/** Whether the organiser can count as an eligible attendee of their own commitment. */
export function organiserEligible(
  actor: Actor,
  category: Category,
  scopeId: string | null,
  eligible: EligiblePerson[],
) {
  if (eligible.some((p) => p.id === actor.employeeId)) return true;
  return category === "DEPARTMENT" && actor.headedDepartmentId === scopeId;
}

/**
 * A participant keeps access to FUTURE project/department commitments only
 * while they still belong to that project/department. History is untouched.
 */
export async function stillInScope(
  employeeId: string,
  departmentId: string,
  c: {
    category: Category;
    projectId: string | null;
    departmentId: string | null;
    createdById: string;
  },
): Promise<boolean> {
  if (c.createdById === employeeId) return true; // organisers keep their own commitments
  if (c.category === "DEPARTMENT") return c.departmentId === departmentId;
  if (c.category === "PROJECT" && c.projectId) {
    const project = await prisma.project.findFirst({
      where: {
        id: c.projectId,
        isActive: true,
        OR: [
          { managerId: employeeId },
          { assignments: { some: { employeeId } } },
        ],
      },
      select: { id: true },
    });
    return !!project;
  }
  return true;
}

/** Active project ids an employee currently belongs to (member or PM). */
export async function currentProjectIds(
  employeeId: string,
): Promise<Set<string>> {
  const projects = await prisma.project.findMany({
    where: {
      isActive: true,
      OR: [
        { managerId: employeeId },
        { assignments: { some: { employeeId } } },
      ],
    },
    select: { id: true },
  });
  return new Set(projects.map((p) => p.id));
}
