import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { SystemRole } from "@/generated/prisma/enums";
import { githubAppSlug, isGitHubConfigured } from "@/lib/connectors/github";
import {
  GITHUB_STATE_COOKIE,
  buildGitHubInstallUrl,
} from "@/lib/connectors/github-shared";
import { requireRole } from "@/lib/permissions";

/*
 * GET /api/connectors/github/connect: the "Connect company GitHub" button on
 * Admin > Connector requests. IT admins only. Sends the IT admin to GitHub
 * to install the app on the company organisation and pick its repositories.
 */
export async function GET(request: NextRequest) {
  await requireRole(SystemRole.IT_ADMIN);
  if (!isGitHubConfigured()) {
    return NextResponse.redirect(
      new URL("/admin/connector-requests?github=not-configured", request.url),
    );
  }

  // A random value GitHub sends back unchanged. The callback only accepts it
  // if it matches this cookie, so nobody can trick someone's browser into
  // connecting a different installation.
  const state = randomBytes(32).toString("base64url");
  const response = NextResponse.redirect(
    buildGitHubInstallUrl(githubAppSlug(), state),
  );
  response.cookies.set(GITHUB_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/api/connectors/github",
    maxAge: 15 * 60,
  });
  return response;
}
