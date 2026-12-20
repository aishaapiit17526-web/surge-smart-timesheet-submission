import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import {
  approvedJiraProjectKeys,
  getCompanyJiraAccount,
} from "@/lib/connectors/jira";
import { requireEmployee } from "@/lib/permissions";

export const metadata: Metadata = { title: "Connections" };

// Shows the signed-in person's own connections, so nothing to prerender
export const instant = false;

/** "EDU", "EDU and FIT", "EDU, FIT and HR" */
function listKeys(keys: string[]): string {
  if (keys.length <= 1) return keys.join("");
  return `${keys.slice(0, -1).join(", ")} and ${keys[keys.length - 1]}`;
}

/**
 * Settings > Connections: which tools fill in this person's timesheet.
 * Read-only: IT connects the company's tools (Admin > Connector requests)
 * after approving a project's request, so employees never connect anything.
 */
export default async function ConnectionsPage() {
  const employee = await requireEmployee();
  const [projectKeys, companyJira] = await Promise.all([
    approvedJiraProjectKeys(employee.id),
    getCompanyJiraAccount(),
  ]);

  const jiraText =
    projectKeys.length === 0
      ? null
      : companyJira
        ? `Connected by IT for ${listKeys(projectKeys)}. Your Jira issues show as suggestions on My timesheet.`
        : `Jira is approved for ${listKeys(projectKeys)}. Waiting for IT to connect it.`;

  return (
    <>
      <PageHeader
        title="Connections"
        description="The tools that fill in your timesheet for you. IT connects them for your projects."
        breadcrumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Connections" },
        ]}
      />

      {jiraText ? (
        <section
          aria-labelledby="jira-heading"
          className="glass flex flex-col gap-1 rounded-[22px] px-6 py-[22px]"
        >
          <h2
            id="jira-heading"
            className="font-heading text-ink m-0 text-lg font-semibold"
          >
            Jira
          </h2>
          <p className="text-sub m-0 text-sm">{jiraText}</p>
        </section>
      ) : (
        <p className="glass text-sub m-0 rounded-[22px] px-6 py-[22px] text-sm">
          No connectors yet. Your project manager can ask IT to connect Jira for
          your project.
        </p>
      )}
    </>
  );
}
