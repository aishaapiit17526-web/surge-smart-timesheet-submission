import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SystemRole } from "@/generated/prisma/enums";
import {
  getInstallationAccount,
  saveCompanyGitHub,
} from "@/lib/connectors/github";
import { GITHUB_STATE_COOKIE } from "@/lib/connectors/github-shared";
import { requireRole } from "@/lib/permissions";

/** Constant-time compare, so the state can't be guessed bit by bit */
function sameState(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/*
 * GET /api/connectors/github/callback: the GitHub App's "Setup URL". GitHub
 * sends the IT admin back here after installing the app (or after changing
 * its repositories), with the installation's id. We ask GitHub, as our app,
 * whether that installation really is ours, then save it as the company
 * GitHub connection. No tokens are stored.
 *
 * GitHub sends our state back after a new install. After a change on
 * GitHub's own pages it sends none; that is still safe to save, because
 * only an installation of our own app (which can only be installed on the
 * company organisation) is accepted.
 */
export async function GET(request: NextRequest) {
  const employee = await requireRole(SystemRole.IT_ADMIN);
  const params = request.nextUrl.searchParams;

  const back = (result: string) => {
    const response = NextResponse.redirect(
      new URL(`/admin/connector-requests?github=${result}`, request.url),
    );
    response.cookies.set(GITHUB_STATE_COOKIE, "", {
      path: "/api/connectors/github",
      maxAge: 0,
    });
    return response;
  };

  const installationId = params.get("installation_id");
  if (!installationId) return back("cancelled");

  const state = params.get("state");
  const expected = request.cookies.get(GITHUB_STATE_COOKIE)?.value;
  if (state && (!expected || !sameState(state, expected))) {
    return back("failed");
  }

  try {
    const account = await getInstallationAccount(installationId);
    if (!account) return back("failed");
    await saveCompanyGitHub(employee.id, { id: installationId, login: account.login });
    return back(params.get("setup_action") === "update" ? "updated" : "connected");
  } catch (error) {
    console.error(
      "[github] connect failed",
      error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : typeof error,
    );
    return back("failed");
  }
}
