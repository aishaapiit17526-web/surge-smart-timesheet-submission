import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SystemRole } from "@/generated/prisma/enums";
import { isJiraConfigured, jiraClientId } from "@/lib/connectors/jira";
import {
  JIRA_STATE_COOKIE,
  buildJiraAuthorizeUrl,
  jiraRedirectUri,
} from "@/lib/connectors/jira-shared";
import { requireRole } from "@/lib/permissions";

/*
 * GET /api/connectors/jira/connect: the "Connect company Jira" button on
 * Admin > Connector requests. IT admins only (anyone else goes to
 * /dashboard): employees never connect Jira themselves. Sends the IT admin
 * to Atlassian's consent page.
 */
export async function GET(request: NextRequest) {
  await requireRole(SystemRole.IT_ADMIN);
  const back = (result: string) =>
    NextResponse.redirect(
      new URL(`/admin/connector-requests?jira=${result}`, request.url),
    );

  if (!isJiraConfigured()) return back("not-configured");

  // A random value Atlassian sends back unchanged. The callback only accepts
  // it if it matches this cookie, so nobody can trick someone's browser into
  // connecting another Jira account.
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
