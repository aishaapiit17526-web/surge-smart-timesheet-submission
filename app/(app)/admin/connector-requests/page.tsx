import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { TabLinks } from "@/components/ui/tab-links";
import { SystemRole } from "@/generated/prisma/enums";
import {
  describeRequest,
  EMPTY_LIST_TEXT,
  formatRequestTime,
  parseStatusParam,
  STATUS_TABS,
} from "@/lib/connectors";
import { requireRole } from "@/lib/permissions";
import {
  countConnectorRequests,
  listConnectorRequests,
  type ConnectorRequestRow,
} from "@/server/connectors";
import { CompanyGitHub } from "./company-github";
import { CompanyJira } from "./company-jira";
import { RequestList, type RequestCardData } from "./request-list";

export const metadata: Metadata = { title: "Connector requests" };

// IT admins only: the role is checked on every request (others are sent
// to /dashboard), so this page can't be prerendered or instant
export const instant = false;

/**
 * Admin > Connector requests (docs/design/f5-f6-connectors 3, 4 and 6).
 * IT admins approve or reject project managers' requests for read-only
 * Jira and GitHub access. ?status=pending|approved|rejected picks the tab.
 */
export default async function ConnectorRequestsPage({
  searchParams,
}: PageProps<"/admin/connector-requests">) {
  await requireRole(SystemRole.IT_ADMIN);
  const params = await searchParams;
  const status = parseStatusParam(params.status);
  // After connecting the company Jira: ?jira=connected, cancelled, ...
  const jiraResult = typeof params.jira === "string" ? params.jira : undefined;
  // After connecting the company GitHub: ?github=connected, cancelled, ...
  const githubResult =
    typeof params.github === "string" ? params.github : undefined;

  const [rows, counts] = await Promise.all([
    listConnectorRequests(status),
    countConnectorRequests(),
  ]);
  const now = new Date();
  const tab = STATUS_TABS.find((item) => item.status === status)!;

  return (
    <>
      <PageHeader
        title="Connector requests"
        description="Approve or reject requests to connect project tools. Approved connections are read-only."
      />

      <CompanyJira result={jiraResult} />
      <CompanyGitHub result={githubResult} />

      <TabLinks
        label="Request status"
        current={tab.slug}
        tabs={STATUS_TABS.map((item) => ({
          id: item.slug,
          label: item.label,
          href: `/admin/connector-requests?status=${item.slug}`,
          count: counts[item.status],
        }))}
      />

      <RequestList
        // A fresh list (and message) for each tab
        key={status}
        heading={`${tab.label} requests`}
        emptyText={EMPTY_LIST_TEXT[status]}
        cards={rows.map((row) => toCard(row, now))}
      />
    </>
  );
}

function toCard(row: ConnectorRequestRow, now: Date): RequestCardData {
  let decision: string | null = null;
  if (row.status !== "PENDING" && row.decidedAt) {
    const verb = row.status === "APPROVED" ? "Approved" : "Rejected";
    const by = row.decidedByName ? ` by ${row.decidedByName}` : "";
    decision = `${verb}${by} · ${formatRequestTime(row.decidedAt, now)}`;
  }

  return {
    id: row.id,
    connector: row.connector,
    title: describeRequest(row.connector, row.target),
    projectName: row.projectName,
    requestedByName: row.requestedByName,
    requestedLabel: formatRequestTime(row.createdAt, now),
    reason: row.reason,
    status: row.status,
    decision,
    rejectionReason: row.rejectionReason,
  };
}
