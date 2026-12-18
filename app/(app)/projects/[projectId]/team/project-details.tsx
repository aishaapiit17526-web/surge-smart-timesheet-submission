import type { ReactNode } from "react";
import { ExternalLinkIcon } from "@/components/layout/icons";
import { JiraKey } from "@/components/projects/jira-key";
import { Avatar, AvatarStack } from "@/components/ui/avatar";
import { formatPeopleCount } from "@/lib/project-team";
import type { ProjectTeam } from "@/server/projects";

const VALUE = "text-ink text-[15px] font-medium";

/** Client | Project manager | Team | Jira, under the page heading */
export function ProjectDetails({
  team,
  boardUrl,
}: {
  team: ProjectTeam;
  /** The Jira board link, or null to show the key without a link */
  boardUrl: string | null;
}) {
  return (
    <section aria-label="Project details" className="glass rounded-[22px]">
      <dl className="m-0 flex flex-wrap gap-x-[22px] gap-y-[18px] px-6 py-[18px]">
        <Detail label="Client" first>
          {team.clientName ? (
            <span className={`${VALUE} leading-7`}>{team.clientName}</span>
          ) : (
            <span className="text-sub text-[15px] leading-7">Not set</span>
          )}
        </Detail>

        <Detail label="Project manager">
          <span className="flex items-center gap-2.5">
            <Avatar name={team.manager.fullName} size={28} />
            <span className={VALUE}>{team.manager.fullName}</span>
          </span>
        </Detail>

        <Detail label="Team">
          <span className="flex items-center gap-2.5">
            <AvatarStack
              size={28}
              people={team.members.map((member) => ({
                id: member.employeeId,
                name: member.fullName,
              }))}
            />
            <span className={VALUE}>
              {formatPeopleCount(team.members.length)}
            </span>
          </span>
        </Detail>

        <Detail label="Jira">
          {team.jiraProjectKey && boardUrl ? (
            <a
              href={boardUrl}
              target="_blank"
              rel="noopener noreferrer"
              // The invisible ::after makes the link a 44px tap target
              className={`focus-ring text-link hover:text-brand relative inline-flex items-center gap-2 self-start rounded text-[15px] leading-7 font-medium no-underline after:absolute after:inset-x-0 after:-inset-y-2 after:content-['']`}
            >
              <JiraKey value={team.jiraProjectKey} size="md" />
              Open board
              <ExternalLinkIcon />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : team.jiraProjectKey ? (
            <span className="leading-7">
              <JiraKey value={team.jiraProjectKey} size="md" />
            </span>
          ) : (
            <span className="text-sub text-[15px] leading-7">Not set</span>
          )}
        </Detail>
      </dl>
    </section>
  );
}

function Detail({
  label,
  first = false,
  children,
}: {
  label: string;
  /** The first one has no divider on its left */
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex min-w-0 flex-[1_1_180px] flex-col gap-2 ${first ? "" : "border-row-line border-l pl-[22px]"}`}
    >
      <dt className="text-sub text-xs">{label}</dt>
      <dd className="m-0 flex min-w-0">{children}</dd>
    </div>
  );
}
