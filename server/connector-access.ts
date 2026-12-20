import type { SystemRole } from "@/generated/prisma/enums";
import { approvedJiraTargets } from "@/lib/connectors/jira-shared";
import { PROJECT_AUDIT_ENTITY } from "@/lib/project-team";
import { prisma } from "@/lib/prisma";

/*
 * Database code for Admin > Jira access: which team members of a project
 * with approved Jira get Jira suggestions on My timesheet. IT switches people
 * on and off. Every change re-checks, inside its own transaction, that the
 * person making it is an IT admin, that the project's Jira is still approved
 * and that the person is on the team, and writes an audit log entry.
 */

const NOT_IT_ADMIN = "Only IT admins can change who gets Jira.";
const NOT_APPROVED =
  "Jira isn't approved for this project any more. Refresh the page.";
const NOT_ON_TEAM =
  "This person isn't on the project's team any more. Refresh the page.";

export interface JiraAccessPerson {
  employeeId: string;
  fullName: string;
  jobTitle: string;
  /** "Project Manager", their project role, or null */
  projectRole: string | null;
  on: boolean;
}

export interface JiraAccessProject {
  projectId: string;
  name: string;
  jiraKey: string;
  people: JiraAccessPerson[];
}

/** The project's active PM and team members (once each) */
function teamOf(project: {
  manager: {
    id: string;
    fullName: string;
    jobTitle: string;
    isActive: boolean;
  };
  assignments: {
    projectRole: string | null;
    employee: {
      id: string;
      fullName: string;
      jobTitle: string;
      isActive: boolean;
    };
  }[];
}) {
  const people = new Map<
    string,
    { fullName: string; jobTitle: string; projectRole: string | null }
  >();
  if (project.manager.isActive) {
    people.set(project.manager.id, {
      fullName: project.manager.fullName,
      jobTitle: project.manager.jobTitle,
      projectRole: "Project Manager",
    });
  }
  for (const { employee, projectRole } of project.assignments) {
    if (employee.isActive && !people.has(employee.id)) {
      people.set(employee.id, {
        fullName: employee.fullName,
        jobTitle: employee.jobTitle,
        projectRole,
      });
    }
  }
  return people;
}

const TEAM_SELECT = {
  manager: {
    select: { id: true, fullName: true, jobTitle: true, isActive: true },
  },
  assignments: {
    select: {
      projectRole: true,
      employee: {
        select: { id: true, fullName: true, jobTitle: true, isActive: true },
      },
    },
  },
} as const;

/** Active projects whose Jira is approved, with their team and switches */
export async function listJiraAccessProjects(): Promise<JiraAccessProject[]> {
  const requests = await prisma.connectorRequest.findMany({
    where: { connector: "JIRA", project: { isActive: true } },
    select: { projectId: true, status: true, target: true, createdAt: true },
  });
  const approved = approvedJiraTargets(requests);
  if (approved.size === 0) return [];

  const projects = await prisma.project.findMany({
    where: { id: { in: [...approved.keys()] } },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      ...TEAM_SELECT,
      access: { where: { connector: "JIRA" }, select: { employeeId: true } },
    },
  });

  return projects.map((project) => {
    const switchedOn = new Set(project.access.map((row) => row.employeeId));
    const people = [...teamOf(project)]
      .map(([employeeId, person]) => ({
        employeeId,
        ...person,
        on: switchedOn.has(employeeId),
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
    return {
      projectId: project.id,
      name: project.name,
      jiraKey: approved.get(project.id)!,
      people,
    };
  });
}

export type JiraAccessResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

/** IT admins only: switches Jira on or off for one person on one project */
export function setJiraPersonAccess(
  reviewer: { id: string; systemRole: SystemRole },
  input: { projectId: string; employeeId: string; on: boolean },
): Promise<JiraAccessResult> {
  const { projectId, employeeId, on } = input;
  if (reviewer.systemRole !== "IT_ADMIN") {
    return Promise.resolve({ ok: false, error: NOT_IT_ADMIN });
  }

  return prisma.$transaction(async (tx): Promise<JiraAccessResult> => {
    const requests = await tx.connectorRequest.findMany({
      where: { projectId, connector: "JIRA" },
      select: { projectId: true, status: true, target: true, createdAt: true },
    });
    const project = await tx.project.findUnique({
      where: { id: projectId },
      select: { name: true, isActive: true, ...TEAM_SELECT },
    });
    if (!project?.isActive || !approvedJiraTargets(requests).has(projectId)) {
      return { ok: false, error: NOT_APPROVED };
    }
    const person = teamOf(project).get(employeeId);
    // Switching off always works, so access can be removed for anyone
    if (on && !person) return { ok: false, error: NOT_ON_TEAM };

    if (on) {
      await tx.connectorAccess.upsert({
        where: {
          projectId_employeeId_connector: {
            projectId,
            employeeId,
            connector: "JIRA",
          },
        },
        update: {},
        create: {
          projectId,
          employeeId,
          connector: "JIRA",
          grantedById: reviewer.id,
        },
      });
    } else {
      await tx.connectorAccess.deleteMany({
        where: { projectId, employeeId, connector: "JIRA" },
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: reviewer.id,
        action: on ? "CONNECTOR_ACCESS_GRANTED" : "CONNECTOR_ACCESS_REVOKED",
        entityType: PROJECT_AUDIT_ENTITY,
        entityId: projectId,
        details: { connector: "JIRA", employeeId },
      },
    });

    const name = person?.fullName ?? "This person";
    return {
      ok: true,
      message: on
        ? `${name} now gets Jira suggestions for ${project.name}.`
        : `${name} no longer gets Jira suggestions for ${project.name}.`,
    };
  });
}
