import { decryptToken, encryptToken } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import {
  approvedProjectKeys,
  jqlForWeek,
  toSuggestions,
  type JiraSuggestionsResult,
} from "./jira-shared";

/*
 * Jira Cloud through Atlassian's OAuth 2.0 (3LO). Server only: uses the
 * client secret and the saved tokens. The parts with no secrets are in
 * jira-shared.ts.
 *
 * Flow: /api/connectors/jira/connect sends the person to Atlassian's consent
 * page -> Atlassian sends them back to /api/connectors/jira/callback with a
 * code -> we swap the code for tokens and save them, encrypted, in
 * ConnectorAccount -> My timesheet asks Jira for their issues this week.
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

/** Thrown when the person has to connect Jira again (e.g. access was revoked) */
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
 * A working access token for this person's saved Jira account. Refreshes it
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

/** The person's Jira issues updated in the week that starts on weekStart */
export async function loadJiraSuggestions(
  employeeId: string,
  weekStart: string,
): Promise<JiraSuggestionsResult> {
  if (!isJiraConfigured()) return { status: "off" };

  // Only issues in projects IT has approved
  const projectKeys = await approvedJiraProjectKeys(employeeId);
  if (projectKeys.length === 0) return { status: "off" };

  const account = await prisma.connectorAccount.findUnique({
    where: { employeeId_connector: { employeeId, connector: "JIRA" } },
  });
  if (!account || !account.jiraCloudId) return { status: "not-connected" };

  try {
    const accessToken = await getAccessToken(account);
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
          jql: jqlForWeek(weekStart, projectKeys),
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
 * Jira project keys IT has approved (F5 asks, F6 approves) for the active
 * projects this person is on, as their PM or as a team member.
 */
export async function approvedJiraProjectKeys(
  employeeId: string,
): Promise<string[]> {
  const requests = await prisma.connectorRequest.findMany({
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
  });
  return approvedProjectKeys(requests);
}

/** Is Jira approved for at least one of this person's projects? */
export async function hasApprovedJiraAccess(
  employeeId: string,
): Promise<boolean> {
  return (await approvedJiraProjectKeys(employeeId)).length > 0;
}
