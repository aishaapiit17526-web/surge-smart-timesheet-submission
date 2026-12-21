import { TimesheetAlerts } from "@/components/layout/timesheet-alerts";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { requireEmployee } from "@/lib/permissions";
import {
  approvalNavInfo,
  listInbox,
  type InboxSort,
  type InboxTab,
} from "@/server/timesheet-approvals/queries";
import { InboxFilters } from "./inbox-filters";
import { InboxTable } from "./inbox-table";

export const metadata: Metadata = { title: "Time approvals" };

// Depends on who is signed in and what waits for them: never prerendered.
export const instant = false;

const TABS: { id: InboxTab; label: string }[] = [
  { id: "mine", label: "Waiting on me" },
  { id: "others", label: "Waiting on others" },
  { id: "done", label: "Done" },
];
const SORTS: InboxSort[] = ["oldest", "newest", "employee", "week"];

function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export default async function ApprovalsPage({
  searchParams,
}: PageProps<"/approvals">) {
  const employee = await requireEmployee();
  // Only reviewers (by today's records, not by job title) have this page
  const { isReviewer } = await approvalNavInfo(employee);
  if (!isReviewer) redirect("/dashboard");

  const params = await searchParams;
  const tabParam = firstParam(params.tab);
  const tab: InboxTab = TABS.some((t) => t.id === tabParam)
    ? (tabParam as InboxTab)
    : "mine";
  const sortParam = firstParam(params.sort);
  const filters = {
    tab,
    q: firstParam(params.q).slice(0, 100),
    project: firstParam(params.project),
    week: firstParam(params.week),
    status: firstParam(params.status),
    sort: SORTS.includes(sortParam as InboxSort)
      ? (sortParam as InboxSort)
      : tab === "done"
        ? "newest"
        : "oldest",
    page: Number.parseInt(firstParam(params.page), 10) || 1,
  };
  const inbox = await listInbox(employee, filters);
  const hasFilters = Boolean(
    filters.q || filters.project || filters.week || filters.status,
  );

  /** This page's URL with some params changed (empty values dropped) */
  function href(changes: Record<string, string>) {
    const next = new URLSearchParams();
    const merged = {
      tab,
      q: filters.q,
      project: filters.project,
      week: filters.week,
      status: filters.status,
      sort: firstParam(params.sort),
      page: "",
      ...changes,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value && !(key === "tab" && value === "mine")) next.set(key, value);
    }
    const query = next.toString();
    return query ? `/approvals?${query}` : "/approvals";
  }

  return (
    <>
      <PageHeader
        title="Time approvals"
        description="Weekly timesheets that need your review, and where the others are."
      />

      {/* Resubmitted timesheets (and the manager's own approved or sent-back weeks) */}
      <TimesheetAlerts />

      <nav aria-label="Approval lists">
        <ul className="glass m-0 inline-flex list-none flex-wrap gap-1 rounded-full p-1">
          {TABS.map((item) => {
            const current = item.id === tab;
            return (
              <li key={item.id}>
                <Link
                  href={href({ tab: item.id, status: "", page: "" })}
                  aria-current={current ? "page" : undefined}
                  className={`focus-ring inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm no-underline ${
                    current
                      ? "bg-nav-active-bg text-nav-active-text shadow-nav-active font-medium"
                      : "text-body hover:bg-nav-hover"
                  }`}
                >
                  {item.label}
                  <span
                    className={`rounded-full px-2 text-xs tabular-nums ${
                      current ? "bg-chip text-ink" : "text-sub"
                    }`}
                  >
                    {inbox.counts[item.id]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <InboxFilters
        tab={tab}
        q={filters.q}
        project={filters.project}
        week={filters.week}
        status={filters.status}
        sort={filters.sort}
        projects={inbox.projects}
        weeks={inbox.weeks}
        statuses={inbox.statuses}
        total={inbox.total}
      />

      <InboxTable
        tab={tab}
        rows={inbox.rows}
        hasFilters={hasFilters}
        clearHref={href({ q: "", project: "", week: "", status: "", sort: "" })}
      />

      {inbox.pageCount > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-center gap-2">
          {inbox.page > 1 ? (
            <Link
              href={href({ page: String(inbox.page - 1) })}
              className="focus-ring text-link inline-flex min-h-11 items-center rounded px-3 text-sm font-medium"
            >
              Previous
            </Link>
          ) : null}
          <span className="text-sub text-sm">
            Page {inbox.page} of {inbox.pageCount}
          </span>
          {inbox.page < inbox.pageCount ? (
            <Link
              href={href({ page: String(inbox.page + 1) })}
              className="focus-ring text-link inline-flex min-h-11 items-center rounded px-3 text-sm font-medium"
            >
              Next
            </Link>
          ) : null}
        </nav>
      )}
    </>
  );
}
