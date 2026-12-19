import { addDays } from "@/lib/timesheet/week";

/*
 * The parts of the Jira connector that need no secrets and no database, so
 * they are safe to import anywhere (and easy to test). The server-only parts
 * are in jira.ts.
 */

/** read:jira-work reads issues; offline_access gives a refresh token */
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
  | { status: "not-connected" }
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

/**
 * JQL for "my issues updated in this week": Monday 00:00 up to (not
 * including) next Monday. Dates come from our own week helpers, never from
 * the browser, so nothing can be injected into the query.
 */
export function jqlForWeek(weekStart: string): string {
  const nextMonday = addDays(weekStart, 7);
  return `assignee = currentUser() AND updated >= "${weekStart}" AND updated < "${nextMonday}" ORDER BY updated DESC`;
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
