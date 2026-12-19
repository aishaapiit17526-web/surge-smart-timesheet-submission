import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectTabs } from "@/components/projects/project-tabs";
import {
  CONNECT_PURPOSE,
  describeTarget,
  formatRequestPhrase,
  getConnectionsAccess,
  NOT_CONNECTED_TEXT,
  PROJECT_CONNECTORS,
  type ConnectionState,
  type ProjectConnector,
} from "@/lib/connectors";
import { buildJiraBoardUrl } from "@/lib/jira";
import { requireEmployee } from "@/lib/permissions";
import { getProjectConnections } from "@/server/connectors";
import {
  getProjectTeam,
  getProjectViewer,
  getTeamPermissions,
} from "@/server/projects";
import { ProjectDetails } from "../team/project-details";
import { ConnectionsPanel, type ConnectorCardData } from "./connections-panel";

export const metadata: Metadata = { title: "Project connections" };

// Who is signed in decides what this page shows, checked on every request
export const instant = false;

/**
 * A project's Jira and GitHub connections (docs/design/f5-f6-connectors 1,
 * 2 and 5).
 * - The project's PM: sees them and asks IT for access
 * - Department Head of the project's department: sees them, read-only
 * - Team members go back to the team; anyone else to /dashboard
 */
export default async function ProjectConnectionsPage({
  params,
}: PageProps<"/projects/[projectId]/connections">) {
  const employee = await requireEmployee();
  const { projectId } = await params;

  const [viewer, team] = await Promise.all([
    getProjectViewer(employee),
    getProjectTeam(projectId),
  ]);
  if (!team) notFound();

  const access = getConnectionsAccess(viewer, {
    departmentId: team.departmentId,
    managerId: team.manager.id,
  });
  if (!access.canView) {
    redirect(
      getTeamPermissions(viewer, team).canView
        ? `/projects/${team.id}/team`
        : "/dashboard",
    );
  }

  const connections = await getProjectConnections(team.id);
  const now = new Date();
  const isHead = !access.canRequest;

  // What to fill in when the PM opens the dialog: the last target asked
  // for, else the project's own Jira key or repository
  const suggested: Record<ProjectConnector, string> = {
    JIRA: connections.lastTargets.JIRA ?? team.jiraProjectKey ?? "",
    GITHUB: connections.lastTargets.GITHUB ?? connections.githubRepo ?? "",
  };

  const cards = PROJECT_CONNECTORS.map((connector) =>
    toCard(connector, connections.states[connector], suggested[connector], now),
  );

  return (
    <>
      <PageHeader
        title={team.name}
        breadcrumbs={
          isHead
            ? [
                { label: "Projects", href: "/department/projects" },
                { label: team.name },
              ]
            : [
                { label: "My projects", href: "/projects" },
                { label: team.name },
              ]
        }
      />

      <ProjectDetails
        team={team}
        boardUrl={buildJiraBoardUrl(team.jiraProjectKey)}
      />

      <ProjectTabs
        projectId={team.id}
        current="connections"
        teamCount={team.members.length}
      />

      <ConnectionsPanel
        projectId={team.id}
        projectName={team.name}
        cards={cards}
        canRequest={access.canRequest}
      />
    </>
  );
}

function toCard(
  connector: ProjectConnector,
  state: ConnectionState,
  suggestedTarget: string,
  now: Date,
): ConnectorCardData {
  const base = { connector, kind: state.kind, suggestedTarget };

  switch (state.kind) {
    case "none":
      return {
        ...base,
        subtitle: NOT_CONNECTED_TEXT[connector],
        note: CONNECT_PURPOSE[connector],
        rejectionReason: null,
      };
    case "pending":
      return {
        ...base,
        subtitle: describeTarget(connector, state.target),
        note: `Requested ${formatRequestPhrase(state.requestedAt, now)}. IT will review it.`,
        rejectionReason: null,
      };
    case "approved":
      return {
        ...base,
        subtitle: `${describeTarget(connector, state.target)} · read-only`,
        note: decidedNote("Approved", state, now),
        rejectionReason: null,
      };
    case "rejected":
      return {
        ...base,
        subtitle: `${describeTarget(connector, state.target)} · read-only`,
        note: decidedNote("Rejected", state, now),
        rejectionReason: state.rejectionReason,
      };
  }
}

/** "Approved by Imran Hashim on 10 Dec." */
function decidedNote(
  verb: "Approved" | "Rejected",
  state: { decidedAt: Date | null; decidedByName: string | null },
  now: Date,
): string | null {
  if (!state.decidedAt) return null;
  const by = state.decidedByName ? ` by ${state.decidedByName}` : "";
  return `${verb}${by} ${formatRequestPhrase(state.decidedAt, now)}.`;
}
