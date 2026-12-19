import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  exchangeJiraCode,
  getJiraMyself,
  getJiraSites,
  hasApprovedJiraAccess,
} from "@/lib/connectors/jira";
import {
  JIRA_SCOPES,
  JIRA_STATE_COOKIE,
  jiraRedirectUri,
} from "@/lib/connectors/jira-shared";
import { encryptToken } from "@/lib/crypto";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/** Constant-time compare, so the state can't be guessed bit by bit */
function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/*
 * GET /api/connectors/jira/callback: Atlassian sends the person back here
 * with a one-time code. We check the state, swap the code for tokens, find
 * their Jira site and save everything (tokens encrypted) for this employee.
 */
export async function GET(request: NextRequest) {
  const employee = await requireEmployee();
  const params = request.nextUrl.searchParams;

  const back = (result: string) => {
    const response = NextResponse.redirect(
      new URL(`/settings/connections?jira=${result}`, request.url),
    );
    // The state is single use
    response.cookies.set(JIRA_STATE_COOKIE, "", {
      path: "/api/connectors/jira",
      maxAge: 0,
    });
    return response;
  };

  // The person clicked "Cancel" on Atlassian's consent page
  if (params.get("error")) return back("cancelled");

  const code = params.get("code");
  const state = params.get("state");
  const expected = request.cookies.get(JIRA_STATE_COOKIE)?.value;
  if (!code || !state || !expected || !sameState(state, expected)) {
    return back("failed");
  }
  if (!(await hasApprovedJiraAccess(employee.id))) return back("not-approved");

  try {
    const tokens = await exchangeJiraCode(
      code,
      jiraRedirectUri(request.nextUrl.origin),
    );

    // The app is "resource-level", so this is the one site they picked
    const sites = await getJiraSites(tokens.access_token);
    const site =
      sites.find((s) => s.scopes.includes("read:jira-work")) ?? sites[0];
    if (!site) return back("no-site");

    const me = await getJiraMyself(tokens.access_token, site.id);
    const data = {
      externalAccountId: me.accountId,
      externalName: me.displayName,
      jiraCloudId: site.id,
      accessTokenEnc: encryptToken(tokens.access_token),
      refreshTokenEnc: tokens.refresh_token
        ? encryptToken(tokens.refresh_token)
        : null,
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      scopes: tokens.scope ?? JIRA_SCOPES.join(" "),
    };

    // One Jira account per employee: connecting again replaces the old one
    const account = await prisma.connectorAccount.upsert({
      where: {
        employeeId_connector: { employeeId: employee.id, connector: "JIRA" },
      },
      update: data,
      create: { employeeId: employee.id, connector: "JIRA", ...data },
    });
    await prisma.auditLog.create({
      data: {
        actorId: employee.id,
        action: "CONNECTOR_CONNECTED",
        entityType: "ConnectorAccount",
        entityId: account.id,
      },
    });

    return back("connected");
  } catch (error) {
    // Never log tokens or codes: only the kind of error
    console.error(
      "[jira] connect failed",
      error instanceof Error ? error.name : typeof error,
    );
    return back("failed");
  }
}
