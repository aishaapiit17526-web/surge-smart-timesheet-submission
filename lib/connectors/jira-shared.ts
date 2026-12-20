import { addDays } from "@/lib/timesheet/week";

/*
 * The parts of the Jira connector that need no secrets and no database, so
 * they are safe to import anywhere (and easy to test). The server-only parts
 * are in jira.ts.
 *
 * IT connects one company Jira account (Admin > Connector requests) and
 * switches Jira on per person (Admin > Jira access). Each employee's
 * suggestions come from that connection: the issues assigned to the Jira
 * user with their work email, in the approved projects IT switched on for
 * them.
 */

/**
 * read:jira-work reads issues; read:jira-user finds people by email;
 * offline_access gives a refresh token
 */
export const JIRA_SCOPES = [
  "read:jira-work",
  "read:jira-user",
  "offline_access",
];

/** Cookie that holds the random "state" while the person is at Atlassian */
export const JIRA_STATE_COOKIE = "jira_oauth_state";

/** An issue offered on My timesheet as time to log */
export interface JiraSuggestion {
  key: string;
  summary: string;
  status: string;
  /** Link to open the issue in Jira, or null without JIRA_BASE_URL */
  url: string | null;
}

/** What My timesheet shows in its "From Jira" box */
export type JiraSuggestionsResult =
  /** The Jira app isn't set up in .env: the box is hidden */
  | { status: "off" }
  /** IT hasn't approved Jira for any of this person's projects */
  | { status: "no-connectors" }
  /** Approved for these projects, but IT hasn't connected the company Jira */
  | { status: "not-connected"; projectKeys: string[] }
  /** No Jira user has this person's work email */
  | { status: "no-jira-user" }
  /** IT has to connect the company Jira again (e.g. access was revoked) */
  | { status: "reconnect" }
  | { status: "error" }
  | { status: "ok"; issues: JiraSuggestion[] };

/** Where Atlassian sends people back. Must match the app's Callback URL. */
export function jiraRedirectUri(origin: string): string {
  return `${origin}/api/connectors/jira/callback`;
}

/** Atlassian's consent page for this app */
export function buildJiraAuthorizeUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: clientId,
    scope: JIRA_SCOPES.join(" "),
    redirect_uri: redirectUri,
    state,
    response_type: "code",
    prompt: "consent",
  });
  return `https://auth.atlassian.com/authorize?${params.toString()}`;
}

/** True for a Jira project key such as "EDU" (2 to 10 capitals or digits) */
export function isJiraProjectKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z][A-Z0-9]{1,9}$/.test(value);
}

/**
 * Project id -> Jira project key, for the projects whose latest Jira request
 * is approved. A project's connection is its latest request (as on the
 * project's Connections tab), so a newer pending or rejected request means
 * it isn't connected.
 */
export function approvedJiraTargets(
  requests: readonly {
    projectId: string;
    status: string;
    target: string;
    createdAt: Date;
  }[],
): Map<string, string> {
  const latest = new Map<string, (typeof requests)[number]>();
  for (const request of requests) {
    const current = latest.get(request.projectId);
    if (!current || request.createdAt > current.createdAt) {
      latest.set(request.projectId, request);
    }
  }
  const approved = new Map<string, string>();
  for (const request of latest.values()) {
    if (request.status === "APPROVED" && isJiraProjectKey(request.target)) {
      approved.set(request.projectId, request.target);
    }
  }
  return approved;
}

/**
 * The Jira project keys one person gets suggestions from: projects whose
 * Jira is approved AND that IT switched on for this person.
 */
export function approvedProjectKeys(
  requests: Parameters<typeof approvedJiraTargets>[0],
  switchedOnProjectIds: ReadonlySet<string>,
): string[] {
  const keys: string[] = [];
  for (const [projectId, key] of approvedJiraTargets(requests)) {
    if (switchedOnProjectIds.has(projectId)) keys.push(key);
  }
  return [...new Set(keys)].sort();
}

/** True for a Jira user's account id, e.g. "5b10ac8d82e05b22cc7d4ef5" */
export function isJiraAccountId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9:_-]{1,128}$/.test(value);
}

/**
 * The Jira user with this work email, from Jira's user search (which matches
 * names and emails). Only real, active people count, not apps. When Jira
 * shows emails, it must be an exact match. When Jira hides them (a privacy
 * setting), one match is used; several are too unsure, so none is picked.
 */
export function pickJiraUser(
  users: readonly {
    accountId?: string;
    accountType?: string;
    active?: boolean;
    emailAddress?: string;
  }[],
  email: string,
): string | null {
  const wanted = email.trim().toLowerCase();
  const people = users.filter(
    (user) =>
      user.accountType === "atlassian" &&
      user.active !== false &&
      isJiraAccountId(user.accountId),
  );
  const exact = people.filter(
    (user) => user.emailAddress?.toLowerCase() === wanted,
  );
  if (exact.length === 1) return exact[0].accountId!;
  const hidden = people.filter((user) => !user.emailAddress);
  if (exact.length === 0 && hidden.length === 1 && people.length === 1) {
    return hidden[0].accountId!;
  }
  return null;
}

/**
 * JQL for "this person's issues in these projects, updated in this week":
 * Monday 00:00 up to (not including) next Monday. The keys and account id
 * are checked and the dates come from our own week helpers, never from the
 * browser, so nothing can be injected into the query.
 */
export function jqlForWeek(
  weekStart: string,
  projectKeys: string[],
  accountId: string,
): string {
  if (!isJiraAccountId(accountId)) throw new Error("Not a Jira account id");
  const nextMonday = addDays(weekStart, 7);
  const projects = projectKeys
    .filter(isJiraProjectKey)
    .map((key) => `"${key}"`)
    .join(", ");
  return `project in (${projects}) AND assignee = "${accountId}" AND updated >= "${weekStart}" AND updated < "${nextMonday}" ORDER BY updated DESC`;
}

/**
 * Jira's search result -> our suggestions. Links use the company's Jira site
 * (JIRA_BASE_URL in .env, e.g. https://your-site.atlassian.net).
 */
export function toSuggestions(
  issues: {
    key: string;
    fields?: { summary?: string; status?: { name?: string } };
  }[],
  siteUrl: string | undefined,
): JiraSuggestion[] {
  const base = siteUrl?.trim().replace(/\/+$/, "");
  return issues.map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? "",
    status: issue.fields?.status?.name ?? "",
    url: base ? `${base}/browse/${encodeURIComponent(issue.key)}` : null,
  }));
}

/** True for a Jira issue key such as "EDU-12" */
export function isJiraIssueKey(value: unknown): value is string {
  return (
    typeof value === "string" && /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/.test(value)
  );
}

/**
 * TimesheetEntry.sourceRef for time logged against a Jira issue. Includes
 * the date and start time, so the same issue can be logged on several days
 * (the table allows one entry per timesheet + source + sourceRef).
 */
export function jiraSourceRef(issueKey: string, date: string, start: string) {
  return `${issueKey}@${date}T${start}`;
}

/**
 * JQL for "the tasks this person can log time to": issues assigned to them
 * in these projects that are still open, or were finished on or after
 * `since` (so work finished last week can still be logged).
 */
export function jqlForMyTasks(
  projectKeys: string[],
  accountId: string,
  since: string,
): string {
  if (!isJiraAccountId(accountId)) throw new Error("Not a Jira account id");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("Not a date");
  const projects = projectKeys
    .filter(isJiraProjectKey)
    .map((key) => `"${key}"`)
    .join(", ");
  return `project in (${projects}) AND assignee = "${accountId}" AND (statusCategory != Done OR updated >= "${since}") ORDER BY key ASC`;
}

/** A Jira issue as a task row: its key, title, status and project key */
export interface JiraTask {
  key: string;
  title: string;
  status: string;
  projectKey: string;
}

/** Jira's search result -> tasks. Issues without a key or title are skipped. */
export function toJiraTasks(
  issues: {
    key?: string;
    fields?: {
      summary?: string;
      status?: { name?: string };
      project?: { key?: string };
    };
  }[],
): JiraTask[] {
  const tasks: JiraTask[] = [];
  for (const issue of issues) {
    if (!isJiraIssueKey(issue.key)) continue;
    const title = issue.fields?.summary?.trim();
    if (!title) continue;
    tasks.push({
      key: issue.key,
      title: title.slice(0, 300),
      status: issue.fields?.status?.name?.slice(0, 60) ?? "",
      // "EDU-12" -> "EDU" when Jira doesn't send the project
      projectKey: issue.fields?.project?.key ?? issue.key.split("-")[0],
    });
  }
  return tasks;
}

/** What the timesheet says about its Jira tasks */
export type JiraTaskSyncResult =
  | { status: "off" }
  | { status: "no-connectors" }
  | { status: "not-connected" }
  | { status: "no-jira-user" }
  | { status: "reconnect" }
  | { status: "error" }
  | { status: "ok"; count: number };
