import { decryptToken, encryptToken } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { addDays } from "@/lib/timesheet/week";
import {
  approvedJiraTargets,
  approvedProjectKeys,
  jqlForMyTasks,
  jqlForWeek,
  pickJiraUser,
  toJiraTasks,
  toSuggestions,
  type JiraSuggestionsResult,
  type JiraTaskSyncResult,
} from "./jira-shared";

/*
 * Jira Cloud through Atlassian's OAuth 2.0 (3LO). Server only: uses the
 * client secret and the saved tokens. The parts with no secrets are in
 * jira-shared.ts.
 *
 * Flow: an IT admin clicks "Connect company Jira" (Admin > Connector
 * requests) -> /api/connectors/jira/connect sends them to Atlassian's consent
 * page -> Atlassian sends them back to /api/connectors/jira/callback with a
 * code -> we swap the code for tokens and save them, encrypted, in
 * ConnectorAccount under that IT admin. That is the company connection:
 * employees never connect Jira themselves. My timesheet then asks Jira, with
 * the company connection, for the employee's own issues this week.
 */

const TOKEN_URL = "https://auth.atlassian.com/oauth/token";
const RESOURCES_URL =
  "https://api.atlassian.com/oauth/token/accessible-resources";
const API_BASE = "https://api.atlassian.com/ex/jira";

/** How many issues the timesheet suggests at most */
const MAX_SUGGESTIONS = 20;

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

/** Thrown when IT has to connect Jira again (e.g. access was revoked) */
export class JiraReconnectNeeded extends Error {}

export function jiraClientId(): string {
  const value = process.env.JIRA_CLIENT_ID;
  if (!value) throw new Error("JIRA_CLIENT_ID is missing from .env");
  return value;
}

function clientSecret(): string {
  const value = process.env.JIRA_CLIENT_SECRET;
  if (!value) throw new Error("JIRA_CLIENT_SECRET is missing from .env");
  return value;
}

/** True when the Jira app keys are set up in .env */
export function isJiraConfigured(): boolean {
  return Boolean(
    process.env.JIRA_CLIENT_ID &&
    process.env.JIRA_CLIENT_SECRET &&
    process.env.TOKEN_ENCRYPTION_KEY,
  );
}

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 403) {
    throw new JiraReconnectNeeded("Atlassian refused the token request");
  }
  if (!response.ok) {
    throw new Error(`Atlassian token request failed (${response.status})`);
  }
  return response.json() as Promise<TokenResponse>;
}

/** Swaps the one-time code from the callback for tokens */
export function exchangeJiraCode(code: string, redirectUri: string) {
  return postToken({
    grant_type: "authorization_code",
    client_id: jiraClientId(),
    client_secret: clientSecret(),
    code,
    redirect_uri: redirectUri,
  });
}

/** The Jira sites the person allowed, as { id (the cloud id), name, url } */
export async function getJiraSites(
  accessToken: string,
): Promise<{ id: string; name: string; url: string; scopes: string[] }[]> {
  const response = await fetch(RESOURCES_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Could not list Jira sites (${response.status})`);
  }
  return response.json();
}

/** The signed-in Jira user, as { accountId, displayName } */
export async function getJiraMyself(
  accessToken: string,
  cloudId: string,
): Promise<{ accountId: string; displayName: string }> {
  const response = await fetch(`${API_BASE}/${cloudId}/rest/api/3/myself`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Could not read the Jira user (${response.status})`);
  }
  return response.json();
}

/**
 * A working access token for the company Jira connection. Refreshes it
 * when it has (nearly) expired. Atlassian replaces the refresh token on every
 * refresh and disables the old one, so the new pair is saved straight away.
 */
async function getAccessToken(account: {
  id: string;
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  expiresAt: Date | null;
}): Promise<string> {
  const stillValid =
    account.expiresAt && account.expiresAt.getTime() - Date.now() > 60_000;
  if (stillValid) return decryptToken(account.accessTokenEnc);

  if (!account.refreshTokenEnc)
    throw new JiraReconnectNeeded("No refresh token");

  const tokens = await postToken({
    grant_type: "refresh_token",
    client_id: jiraClientId(),
    client_secret: clientSecret(),
    refresh_token: decryptToken(account.refreshTokenEnc),
  });
  await prisma.connectorAccount.update({
    where: { id: account.id },
    data: {
      accessTokenEnc: encryptToken(tokens.access_token),
      ...(tokens.refresh_token
        ? { refreshTokenEnc: encryptToken(tokens.refresh_token) }
        : {}),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    },
  });
  return tokens.access_token;
}

/**
 * The company Jira connection: the one an IT admin made. Only an active IT
 * admin's connection counts, so it stops working if they leave or change
 * role (another IT admin then connects again).
 */
export function getCompanyJiraAccount() {
  return prisma.connectorAccount.findFirst({
    where: {
      connector: "JIRA",
      jiraCloudId: { not: null },
      employee: { systemRole: "IT_ADMIN", isActive: true },
    },
    orderBy: { updatedAt: "desc" },
    include: { employee: { select: { fullName: true } } },
  });
}

/** GET with the company token; 401/403 means IT has to connect again */
async function jiraGet(
  accessToken: string,
  cloudId: string,
  path: string,
): Promise<unknown> {
  const response = await fetch(`${API_BASE}/${cloudId}${path}`, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
  });
  if (response.status === 401 || response.status === 403) {
    throw new JiraReconnectNeeded("Jira refused the company connection");
  }
  if (!response.ok) throw new Error(`Jira request failed (${response.status})`);
  return response.json();
}

/** The account id of the Jira user with this work email, or null */
async function findJiraAccountId(
  accessToken: string,
  cloudId: string,
  email: string,
): Promise<string | null> {
  const params = new URLSearchParams({ query: email, maxResults: "10" });
  const users = await jiraGet(
    accessToken,
    cloudId,
    `/rest/api/3/user/search?${params.toString()}`,
  );
  return Array.isArray(users) ? pickJiraUser(users, email) : null;
}

/**
 * The employee's Jira issues updated in the week that starts on weekStart:
 * assigned to the Jira user with their work email, in the projects IT
 * approved for them, read through the company Jira connection.
 */
export async function loadJiraSuggestions(
  employeeId: string,
  weekStart: string,
): Promise<JiraSuggestionsResult> {
  if (!isJiraConfigured()) return { status: "off" };

  // Only issues in projects IT has approved
  const projectKeys = await approvedJiraProjectKeys(employeeId);
  if (projectKeys.length === 0) return { status: "no-connectors" };

  const [account, employee] = await Promise.all([
    getCompanyJiraAccount(),
    prisma.employeeProfile.findUnique({
      where: { id: employeeId },
      select: { email: true },
    }),
  ]);
  if (!account || !account.jiraCloudId) {
    return { status: "not-connected", projectKeys };
  }
  if (!employee) return { status: "no-jira-user" };

  try {
    const accessToken = await getAccessToken(account);
    const accountId = await findJiraAccountId(
      accessToken,
      account.jiraCloudId,
      employee.email,
    );
    if (!accountId) return { status: "no-jira-user" };

    const response = await fetch(
      `${API_BASE}/${account.jiraCloudId}/rest/api/3/search/jql`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jql: jqlForWeek(weekStart, projectKeys, accountId),
          fields: ["summary", "status"],
          maxResults: MAX_SUGGESTIONS,
        }),
        cache: "no-store",
      },
    );
    if (response.status === 401 || response.status === 403) {
      return { status: "reconnect" };
    }
    if (!response.ok) {
      console.error("[jira] search failed", response.status);
      return { status: "error" };
    }
    const data = (await response.json()) as {
      issues?: Parameters<typeof toSuggestions>[0];
    };
    return {
      status: "ok",
      issues: toSuggestions(data.issues ?? [], process.env.JIRA_BASE_URL),
    };
  } catch (error) {
    if (error instanceof JiraReconnectNeeded) return { status: "reconnect" };
    // Never log tokens: only the kind of error
    console.error(
      "[jira] could not load suggestions",
      error instanceof Error ? error.name : typeof error,
    );
    return { status: "error" };
  }
}

/**
 * Jira project keys this person gets suggestions from: active projects they
 * are on (as PM or team member) whose Jira IT approved (F5 asks, F6
 * approves) AND that IT switched on for them (Admin > Jira access).
 */
export async function approvedJiraProjectKeys(
  employeeId: string,
): Promise<string[]> {
  const [requests, access] = await Promise.all([
    prisma.connectorRequest.findMany({
      where: {
        connector: "JIRA",
        project: {
          isActive: true,
          OR: [
            { managerId: employeeId },
            { assignments: { some: { employeeId } } },
          ],
        },
      },
      select: { projectId: true, status: true, target: true, createdAt: true },
    }),
    prisma.connectorAccess.findMany({
      where: { employeeId, connector: "JIRA" },
      select: { projectId: true },
    }),
  ]);
  return approvedProjectKeys(
    requests,
    new Set(access.map((row) => row.projectId)),
  );
}

/** How many tasks are read from Jira for one person at most */
const MAX_TASKS = 100;
/** Don't ask Jira again for the same person within this time */
const SYNC_EVERY_MS = 2 * 60 * 1000;
const lastSync = new Map<string, { at: number; result: JiraTaskSyncResult }>();

/**
 * Brings the person's Jira issues into the timesheet as task rows: every
 * open issue assigned to them (and ones finished since last week) in the
 * projects IT approved and switched on for them, read through the company
 * Jira connection. Issues become ProjectTask rows assigned to them, so they
 * show on their grid. Issues no longer assigned to them in Jira are
 * unassigned here too; hours already logged to them stay.
 */
export async function syncMyJiraTasks(
  employeeId: string,
  currentWeekStart: string,
): Promise<JiraTaskSyncResult> {
  const recent = lastSync.get(employeeId);
  if (recent && Date.now() - recent.at < SYNC_EVERY_MS) return recent.result;
  const result = await syncNow(employeeId, currentWeekStart);
  lastSync.set(employeeId, { at: Date.now(), result });
  return result;
}

async function syncNow(
  employeeId: string,
  currentWeekStart: string,
): Promise<JiraTaskSyncResult> {
  if (!isJiraConfigured()) return { status: "off" };

  // Project id -> Jira key, for approved projects IT switched on for them
  const [requests, access] = await Promise.all([
    prisma.connectorRequest.findMany({
      where: {
        connector: "JIRA",
        project: {
          isActive: true,
          OR: [
            { managerId: employeeId },
            { assignments: { some: { employeeId } } },
          ],
        },
      },
      select: { projectId: true, status: true, target: true, createdAt: true },
    }),
    prisma.connectorAccess.findMany({
      where: { employeeId, connector: "JIRA" },
      select: { projectId: true },
    }),
  ]);
  const switchedOn = new Set(access.map((row) => row.projectId));
  const projectByKey = new Map<string, string>();
  for (const [projectId, key] of approvedJiraTargets(requests)) {
    if (switchedOn.has(projectId)) projectByKey.set(key, projectId);
  }
  if (projectByKey.size === 0) return { status: "no-connectors" };

  const [account, employee] = await Promise.all([
    getCompanyJiraAccount(),
    prisma.employeeProfile.findUnique({
      where: { id: employeeId },
      select: { email: true },
    }),
  ]);
  if (!account || !account.jiraCloudId) return { status: "not-connected" };
  if (!employee) return { status: "no-jira-user" };

  try {
    const accessToken = await getAccessToken(account);
    const accountId = await findJiraAccountId(
      accessToken,
      account.jiraCloudId,
      employee.email,
    );
    if (!accountId) return { status: "no-jira-user" };

    const response = await fetch(
      `${API_BASE}/${account.jiraCloudId}/rest/api/3/search/jql`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          jql: jqlForMyTasks(
            [...projectByKey.keys()],
            accountId,
            addDays(currentWeekStart, -7),
          ),
          fields: ["summary", "status", "project"],
          maxResults: MAX_TASKS,
        }),
        cache: "no-store",
      },
    );
    if (response.status === 401 || response.status === 403) {
      return { status: "reconnect" };
    }
    if (!response.ok) {
      console.error("[jira] task search failed", response.status);
      return { status: "error" };
    }
    const data = (await response.json()) as {
      issues?: Parameters<typeof toJiraTasks>[0];
    };
    const tasks = toJiraTasks(data.issues ?? []).filter((task) =>
      projectByKey.has(task.projectKey),
    );

    const syncedIds: string[] = [];
    for (const task of tasks) {
      const projectId = projectByKey.get(task.projectKey)!;
      const saved = await prisma.projectTask.upsert({
        where: { projectId_key: { projectId, key: task.key } },
        update: {
          title: task.title,
          status: task.status || null,
          source: "JIRA",
          assigneeId: employeeId,
          isActive: true,
        },
        create: {
          projectId,
          key: task.key,
          title: task.title,
          status: task.status || null,
          source: "JIRA",
          assigneeId: employeeId,
        },
        select: { id: true },
      });
      syncedIds.push(saved.id);
    }

    // Reassigned to someone else in Jira (or finished long ago): no longer
    // a row for this person. Their logged hours stay on their timesheets.
    await prisma.projectTask.updateMany({
      where: {
        assigneeId: employeeId,
        source: "JIRA",
        projectId: { in: [...projectByKey.values()] },
        id: { notIn: syncedIds },
      },
      data: { assigneeId: null },
    });

    return { status: "ok", count: tasks.length };
  } catch (error) {
    if (error instanceof JiraReconnectNeeded) return { status: "reconnect" };
    // Never log tokens: only the kind of error
    console.error(
      "[jira] could not sync tasks",
      error instanceof Error ? error.name : typeof error,
    );
    return { status: "error" };
  }
}
