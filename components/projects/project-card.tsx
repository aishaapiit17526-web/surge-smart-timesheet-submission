import Link from "next/link";
import { ArrowRightIcon, InfoIcon, TickIcon } from "@/components/layout/icons";
import { AvatarStack } from "@/components/ui/avatar";
import { describeRoleStatus, formatPeopleCount } from "@/lib/project-team";
import type { ProjectCardData } from "@/server/projects";
import { JiraKey } from "./jira-key";

/**
 * The project cards (docs/design/f3-f4-project-teams/1-department-projects),
 * used on both the Department Head's Projects page and My projects.
 */
export function ProjectCardList({
  projects,
  linkLabel,
}: {
  projects: ProjectCardData[];
  /** "Manage team" or "View team" for each project */
  linkLabel: (project: ProjectCardData) => string;
}) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-4 p-0">
      {projects.map((project) => (
        <li key={project.id} className="flex min-w-0 flex-[1_1_380px]">
          <ProjectCard project={project} linkLabel={linkLabel(project)} />
        </li>
      ))}
    </ul>
  );
}

/**
 * The "Manage team" link's invisible ::after covers the whole card, so a
 * click anywhere on it opens the team, and keyboard users get one link per
 * card.
 */
function ProjectCard({
  project,
  linkLabel,
}: {
  project: ProjectCardData;
  linkLabel: string;
}) {
  return (
    <article className="glass lift w-full min-w-0 rounded-[22px]">
      <div className="flex flex-col gap-4 px-6 py-[22px]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="font-heading text-ink m-0 text-xl font-semibold wrap-break-word">
              {project.name}
            </h2>
            {project.clientName && (
              <p className="text-sub m-0 text-sm">{project.clientName}</p>
            )}
          </div>
          {project.jiraProjectKey && (
            <span className="text-sub inline-flex flex-none items-center gap-1.5 text-xs whitespace-nowrap">
              Jira <JiraKey value={project.jiraProjectKey} />
            </span>
          )}
        </div>

        <dl className="m-0 flex flex-wrap gap-7 text-sm">
          <div className="flex flex-col gap-0.5">
            <dt className="text-sub text-xs">Project manager</dt>
            <dd className="text-ink m-0 font-medium">{project.managerName}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-sub text-xs">Team</dt>
            <dd className="text-ink m-0 font-medium">
              {formatPeopleCount(project.members.length)}
            </dd>
          </div>
        </dl>

        <div className="border-row-line flex flex-wrap items-center justify-between gap-3 border-t pt-3.5">
          <AvatarStack
            people={project.members.map((member) => ({
              id: member.employeeId,
              name: member.fullName,
            }))}
          />
          <RoleStatus withoutRole={project.withoutRole} />
        </div>

        <Link
          href={`/projects/${project.id}/team`}
          className="text-link hover:text-brand focus-visible:after:outline-focus inline-flex items-center gap-1.5 self-start text-sm font-medium no-underline after:absolute after:inset-0 after:rounded-[22px] after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2"
        >
          {linkLabel}
          <span className="sr-only"> for {project.name}</span>
          <ArrowRightIcon />
        </Link>
      </div>
    </article>
  );
}

/** "1 person has no role yet" in red, or "Everyone has a role" with a tick */
function RoleStatus({ withoutRole }: { withoutRole: number }) {
  const text = describeRoleStatus(withoutRole);

  return withoutRole > 0 ? (
    <span className="text-danger inline-flex items-center gap-1.5 text-[13px]">
      <InfoIcon size={14} />
      {text}
    </span>
  ) : (
    <span className="text-sub inline-flex items-center gap-1.5 text-[13px]">
      <TickIcon />
      {text}
    </span>
  );
}

/** Shown instead of the cards when there are none */
export function ProjectsEmptyState({ message }: { message: string }) {
  return (
    <section className="glass rounded-[22px] px-6 py-12 text-center">
      <p className="text-ink m-0 text-[15px] font-medium">{message}</p>
    </section>
  );
}
