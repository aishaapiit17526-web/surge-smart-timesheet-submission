import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  hasApprovedJiraAccess,
  isJiraConfigured,
  jiraClientId,
} from "@/lib/connectors/jira";
import {
  JIRA_STATE_COOKIE,
  buildJiraAuthorizeUrl,
  jiraRedirectUri,
} from "@/lib/connectors/jira-shared";
import { requireEmployee } from "@/lib/permissions";

/*
 * GET /api/connectors/jira/connect: the "Connect Jira" button.
 * Sends the signed-in employee to Atlassian's consent page, but only once IT
 * has approved Jira for them (F5 asks, F6 approves).
 */
export async function GET(request: NextRequest) {
  const employee = await requireEmployee();
  const back = (result: string) =>
    NextResponse.redirect(
      new URL(`/settings/connections?jira=${result}`, request.url),
    );

  if (!isJiraConfigured()) return back("not-configured");
  if (!(await hasApprovedJiraAccess(employee.id))) return back("not-approved");

  // A random value Atlassian sends back unchanged. The callback only accepts
  // it if it matches this cookie, so nobody can trick someone's browser into
  // connecting another person's Jira account.
  const state = randomBytes(32).toString("base64url");
  const response = NextResponse.redirect(
    buildJiraAuthorizeUrl(
      jiraClientId(),
      jiraRedirectUri(request.nextUrl.origin),
      state,
    ),
  );
  response.cookies.set(JIRA_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/api/connectors/jira",
    maxAge: 10 * 60,
  });
  return response;
}
