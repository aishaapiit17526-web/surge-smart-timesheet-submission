import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { InfoIcon } from "@/components/layout/icons";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectTabs } from "@/components/projects/project-tabs";
import { getConnectionsAccess } from "@/lib/connectors";
import { buildJiraBoardUrl } from "@/lib/jira";
import { requireEmployee } from "@/lib/permissions";
import {
  describeMissingRoles,
  formatAddedDate,
  getMembersWithoutRole,
} from "@/lib/project-team";
import {
  getProjectTeam,
  getProjectViewer,
  getTeamPermissions,
  listAddPeopleCandidates,
} from "@/server/projects";
import { AddPeople } from "./add-people";
import { ProjectDetails } from "./project-details";
import { TeamTable } from "./team-table";

export const metadata: Metadata = { title: "Project team" };

// Who is signed in decides what this page shows, checked on every request
export const instant = false;

/**
 * A project's team (docs/design/f3-f4-project-teams 2, 4 and 5).
 * - Department Head of the project's department: Add people and Remove
 * - The project's PM: sets each member's project role
 * - Team members: read-only
 * - Anyone else is sent to /dashboard
 * The PM and the Department Head also get the Connections tab.
 */
export default async function ProjectTeamPage({
  params,
}: PageProps<"/projects/[projectId]/team">) {
  const employee = await requireEmployee();
  const { projectId } = await params;

  const [viewer, team] = await Promise.all([
    getProjectViewer(employee),
    getProjectTeam(projectId),
  ]);
  if (!team) notFound();

  const permissions = getTeamPermissions(viewer, team);
  if (!permissions.canView) redirect("/dashboard");

  const showTabs = getConnectionsAccess(viewer, {
    departmentId: team.departmentId,
    managerId: team.manager.id,
  }).canView;

  const candidates = permissions.canAddRemove
    ? await listAddPeopleCandidates(team)
    : [];

  const now = new Date();
  const missingRoles = permissions.canSetRoles
    ? describeMissingRoles(getMembersWithoutRole(team.members), now)
    : null;

  return (
    <>
      <PageHeader
        title={team.name}
        breadcrumbs={
          permissions.canAddRemove
            ? [
                { label: "Projects", href: "/department/projects" },
                { label: team.name },
              ]
            : [
                { label: "My projects", href: "/projects" },
                { label: team.name },
              ]
        }
        actions={
          permissions.canAddRemove ? (
            <AddPeople
              projectId={team.id}
              projectName={team.name}
              departmentName={team.departmentName}
              candidates={candidates}
            />
          ) : undefined
        }
      />

      <ProjectDetails
        team={team}
        boardUrl={buildJiraBoardUrl(team.jiraProjectKey)}
      />

      {showTabs && (
        <ProjectTabs
          projectId={team.id}
          current="team"
          teamCount={team.members.length}
        />
      )}

      {missingRoles && (
        <div
          role="status"
          className="bg-danger-bg text-ink flex items-center gap-3 rounded-[14px] px-4 py-3.5"
        >
          <span className="text-brand flex">
            <InfoIcon />
          </span>
          <p className="m-0 text-sm">
            {missingRoles.name && (
              <span className="font-medium">{missingRoles.name}</span>
            )}
            {missingRoles.text}
          </p>
        </div>
      )}

      <TeamTable
        projectId={team.id}
        projectName={team.name}
        canAddRemove={permissions.canAddRemove}
        canSetRoles={permissions.canSetRoles}
        members={team.members.map((member) => ({
          employeeId: member.employeeId,
          fullName: member.fullName,
          jobTitle: member.jobTitle,
          projectRole: member.projectRole,
          addedLabel: formatAddedDate(member.assignedAt, now),
          isManager: member.isManager,
        }))}
      />
    </>
  );
}
