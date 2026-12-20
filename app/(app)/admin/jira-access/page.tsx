import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { getCompanyJiraAccount } from "@/lib/connectors/jira";
import { requireRole } from "@/lib/permissions";
import { listJiraAccessProjects } from "@/server/connector-access";
import { PersonAccess } from "./person-access";

export const metadata: Metadata = { title: "Jira access" };

// IT admins only: the role is checked on every request
export const instant = false;

/**
 * Admin > Jira access: for each project whose Jira IT approved, who on the
 * team gets their Jira issues as suggestions on My timesheet.
 */
export default async function JiraAccessPage() {
  await requireRole(SystemRole.IT_ADMIN);
  const [projects, companyJira] = await Promise.all([
    listJiraAccessProjects(),
    getCompanyJiraAccount(),
  ]);

  return (
    <>
      <PageHeader
        title="Jira access"
        description="Choose who on each approved project gets their Jira issues as suggestions on My timesheet."
        breadcrumbs={[
          { label: "Connector requests", href: "/admin/connector-requests" },
          { label: "Jira access" },
        ]}
      />

      {!companyJira && (
        <p
          role="status"
          className="glass border-brand text-body m-0 rounded-[16px] border-l-4 px-5 py-3 text-sm"
        >
          The company Jira isn&apos;t connected yet, so nobody gets suggestions.
          Connect it on Connector requests.
        </p>
      )}

      {projects.length === 0 ? (
        <p className="glass text-sub m-0 rounded-[22px] px-6 py-[22px] text-sm">
          No project has Jira approved yet. Approve a Jira request first.
        </p>
      ) : (
        projects.map((project) => (
          <section
            key={project.projectId}
            aria-labelledby={`jira-access-${project.projectId}`}
            className="glass flex flex-col gap-3 rounded-[22px] px-6 py-[22px]"
          >
            <div className="flex flex-col gap-1">
              <h2
                id={`jira-access-${project.projectId}`}
                className="font-heading text-ink m-0 text-lg font-semibold"
              >
                {project.name}
              </h2>
              <p className="text-sub m-0 text-sm">
                Jira · Project {project.jiraKey} ·{" "}
                {project.people.filter((person) => person.on).length} of{" "}
                {project.people.length} switched on
              </p>
            </div>
            <PersonAccess
              projectId={project.projectId}
              projectName={project.name}
              people={project.people}
            />
          </section>
        ))
      )}
    </>
  );
}
