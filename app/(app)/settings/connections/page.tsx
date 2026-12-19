import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { BUTTON_STYLES } from "@/components/ui/button";
import { hasApprovedJiraAccess, isJiraConfigured } from "@/lib/connectors/jira";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { disconnectJira } from "./actions";

export const metadata: Metadata = { title: "Connections" };

// Shows the signed-in person's own connections, so nothing to prerender
export const instant = false;

/** Messages after coming back from Atlassian (?jira=...) */
const JIRA_MESSAGES: Record<string, { text: string; good: boolean }> = {
  connected: { text: "Jira is connected.", good: true },
  cancelled: { text: "Jira wasn't connected: you cancelled.", good: false },
  "not-approved": {
    text: "IT hasn't approved Jira for any of your projects yet. Your project manager can request it.",
    good: false,
  },
  "not-configured": {
    text: "Jira isn't set up for this app yet. Ask IT.",
    good: false,
  },
  "no-site": {
    text: "No Jira site was chosen. Try again and pick your company's site.",
    good: false,
  },
  failed: {
    text: "Jira couldn't be connected. Please try again.",
    good: false,
  },
};

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  });
}

export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const employee = await requireEmployee();
  const { jira } = await searchParams;
  const message = typeof jira === "string" ? JIRA_MESSAGES[jira] : undefined;

  const [account, approved] = await Promise.all([
    prisma.connectorAccount.findUnique({
      where: {
        employeeId_connector: { employeeId: employee.id, connector: "JIRA" },
      },
      select: { externalName: true, connectedAt: true },
    }),
    hasApprovedJiraAccess(employee.id),
  ]);
  const configured = isJiraConfigured();

  return (
    <>
      <PageHeader
        title="Connections"
        description="Connect the tools that fill in your timesheet for you."
        breadcrumbs={[
          { label: "Settings", href: "/settings" },
          { label: "Connections" },
        ]}
      />

      {message && (
        <p
          role="status"
          className={`glass m-0 rounded-[16px] border-l-4 px-5 py-3 text-sm ${
            message.good ? "border-ink text-ink" : "border-brand text-body"
          }`}
        >
          {message.text}
        </p>
      )}

      <section
        aria-labelledby="jira-heading"
        className="glass flex flex-wrap items-center gap-4 rounded-[22px] px-6 py-[22px]"
      >
        <div className="flex min-w-[220px] flex-1 flex-col gap-1">
          <h2
            id="jira-heading"
            className="font-heading text-ink m-0 text-lg font-semibold"
          >
            Jira
          </h2>
          <p className="text-sub m-0 text-sm">
            {account
              ? `Connected as ${account.externalName ?? "your Jira account"} since ${formatDate(account.connectedAt)}. Your Jira issues show as suggestions on My timesheet.`
              : approved
                ? "Show your Jira issues as suggestions on My timesheet."
                : "Waiting for IT to approve Jira for one of your projects. Your project manager can request it."}
          </p>
        </div>

        {account ? (
          <form action={disconnectJira}>
            <button type="submit" className={BUTTON_STYLES.secondary}>
              Disconnect
            </button>
          </form>
        ) : (
          approved &&
          configured && (
            // A plain link: it goes to a route handler, which sends the
            // browser on to Atlassian
            <a
              href="/api/connectors/jira/connect"
              className={BUTTON_STYLES.primary}
            >
              Connect Jira
            </a>
          )
        )}
      </section>
    </>
  );
}
