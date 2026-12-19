import { TabLinks } from "@/components/ui/tab-links";

export type ProjectTab = "team" | "connections";

/**
 * Team | Connections, under a project's details
 * (docs/design/f5-f6-connectors 1). Each tab is its own page, so the
 * address keeps the open tab when the page is refreshed or shared.
 * Only shown to people who may see Connections (the project's PM and the
 * Department Head); everyone else just sees the team.
 */
export function ProjectTabs({
  projectId,
  current,
  teamCount,
}: {
  projectId: string;
  current: ProjectTab;
  teamCount: number;
}) {
  return (
    <TabLinks
      label="Project sections"
      current={current}
      tabs={[
        {
          id: "team",
          label: "Team",
          href: `/projects/${projectId}/team`,
          count: teamCount,
        },
        {
          id: "connections",
          label: "Connections",
          href: `/projects/${projectId}/connections`,
        },
      ]}
    />
  );
}
