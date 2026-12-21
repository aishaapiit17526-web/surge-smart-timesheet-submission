import { createSign } from "node:crypto";
import { loadLoggableProjects } from "@/lib/timesheet/load";
import { prisma } from "@/lib/prisma";
import {
  approvedGitHubRepos,
  sriLankaDayRange,
  toCommitSuggestions,
  type CommitSuggestion,
  type CommitSuggestionsResult,
} from "./github-shared";

/*
 * GitHub through a GitHub App. Server only: uses the app's private key.
 *
 * Flow: an IT admin clicks "Connect company GitHub" (Admin > Connector
 * requests) -> /api/connectors/github/connect sends them to GitHub to install
 * the app on the company organisation and pick its repositories -> GitHub
 * sends them back to /api/connectors/github/callback with the installation's
 * id, which is saved in ConnectorAccount as the company connection. No
 * tokens are stored: each time commits are needed, the app signs a short
 * request with its private key and GitHub gives it a pass that lasts an
 * hour, read-only and only for the repositories IT picked.
 *
 * .env: GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY_BASE64
 */

const API = "https://api.github.com";

export class GitHubNotConnected extends Error {}

export function isGitHubConfigured(): boolean {
  return Boolean(
    process.env.GITHUB_APP_ID?.trim() &&
      process.env.GITHUB_APP_SLUG?.trim() &&
      process.env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim(),
  );
}

export function githubAppSlug(): string {
  const slug = process.env.GITHUB_APP_SLUG?.trim();
  if (!slug) throw new Error("GITHUB_APP_SLUG is not set");
  return slug;
}

function privateKey(): string {
  const encoded = process.env.GITHUB_APP_PRIVATE_KEY_BASE64?.trim();
  if (!encoded) throw new Error("GITHUB_APP_PRIVATE_KEY_BASE64 is not set");
  return Buffer.from(encoded, "base64").toString("utf8");
}

/** A short-lived token proving "this is our GitHub App" (10 minutes at most) */
function appJwt(): string {
  const appId = process.env.GITHUB_APP_ID?.trim();
  if (!appId) throw new Error("GITHUB_APP_ID is not set");
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  // iat a minute back allows for a slightly wrong clock
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 9 * 60, iss: appId })}`;
  const signature = createSign("RSA-SHA256")
    .update(unsigned)
    .sign(privateKey())
    .toString("base64url");
  return `${unsigned}.${signature}`;
}

async function github(
  path: string,
  token: string,
  init: { method?: string } = {},
): Promise<Response> {
  return fetch(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "surge-smart-timesheet",
    },
    cache: "no-store",
  });
}

/**
 * The organisation (or account) an installation of our app belongs to, or
 * null if it isn't one of ours. Used to check the id GitHub sent back.
 */
export async function getInstallationAccount(
  installationId: string,
): Promise<{ login: string } | null> {
  if (!/^\d{1,20}$/.test(installationId)) return null;
  const response = await github(`/app/installations/${installationId}`, appJwt());
  if (!response.ok) {
    // 401: GITHUB_APP_ID or the private key is wrong; 404: not our app's
    console.error("[github] installation check failed", response.status);
    return null;
  }
  const data = (await response.json()) as { account?: { login?: string } };
  return data.account?.login ? { login: data.account.login } : null;
}

/**
 * Where our app is installed, read with the app's own key: used when IT
 * installed it straight on GitHub, so GitHub never sent them back here.
 */
export async function listAppInstallations(): Promise<
  { id: string; login: string }[]
> {
  const response = await github("/app/installations?per_page=10", appJwt());
  if (!response.ok) {
    // 401: GITHUB_APP_ID or the private key is wrong
    console.error("[github] listing installations failed", response.status);
    throw new Error(`GitHub request failed (${response.status})`);
  }
  const data = (await response.json()) as {
    id?: number;
    account?: { login?: string };
  }[];
  return (Array.isArray(data) ? data : []).flatMap((item) =>
    item.id && item.account?.login
      ? [{ id: String(item.id), login: item.account.login }]
      : [],
  );
}

/**
 * Saves the installation as the company GitHub connection, made by this IT
 * admin. Connecting again replaces any older connection.
 */
export async function saveCompanyGitHub(
  employeeId: string,
  installation: { id: string; login: string },
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.connectorAccount.deleteMany({
      where: { connector: "GITHUB", employeeId: { not: employeeId } },
    });
    const data = {
      externalAccountId: installation.id,
      externalName: installation.login,
      // Nothing secret is kept: passes are asked for when needed
      accessTokenEnc: "",
      refreshTokenEnc: null,
      expiresAt: null,
      scopes: "contents:read",
    };
    const saved = await tx.connectorAccount.upsert({
      where: { employeeId_connector: { employeeId, connector: "GITHUB" } },
      update: data,
      create: { employeeId, connector: "GITHUB", ...data },
    });
    await tx.auditLog.create({
      data: {
        actorId: employeeId,
        action: "CONNECTOR_CONNECTED",
        entityType: "ConnectorAccount",
        entityId: saved.id,
        details: { connector: "GITHUB", organisation: installation.login },
      },
    });
  });
}

/** Removes the app from the company organisation on GitHub */
export async function uninstallGitHubApp(installationId: string): Promise<void> {
  if (!/^\d{1,20}$/.test(installationId)) return;
  await github(`/app/installations/${installationId}`, appJwt(), {
    method: "DELETE",
  });
}

/** The company GitHub connection: the one an active IT admin made */
export function getCompanyGitHubAccount() {
  return prisma.connectorAccount.findFirst({
    where: {
      connector: "GITHUB",
      employee: { systemRole: "IT_ADMIN", isActive: true },
    },
    orderBy: { updatedAt: "desc" },
    include: { employee: { select: { fullName: true } } },
  });
}

// Passes GitHub gives the app, kept in memory until shortly before they end
const passes = new Map<string, { token: string; expiresAt: number }>();

async function installationToken(installationId: string): Promise<string> {
  const cached = passes.get(installationId);
  if (cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) {
    return cached.token;
  }
  const response = await github(
    `/app/installations/${installationId}/access_tokens`,
    appJwt(),
    { method: "POST" },
  );
  if (response.status === 404 || response.status === 401) {
    throw new GitHubNotConnected("The app is no longer installed");
  }
  if (!response.ok) throw new Error(`GitHub token request failed (${response.status})`);
  const data = (await response.json()) as { token: string; expires_at: string };
  passes.set(installationId, {
    token: data.token,
    expiresAt: Date.parse(data.expires_at),
  });
  return data.token;
}

/**
 * Commits to suggest as notes for one grid cell: the employee's commits on
 * that day (by their work email) that mention the task's Jira key, in the
 * repository IT approved for the task's project.
 */
export async function loadCommitSuggestions(
  employeeId: string,
  taskId: string,
  date: string,
): Promise<CommitSuggestionsResult> {
  if (!isGitHubConfigured()) return { status: "none" };

  const task = await prisma.projectTask.findUnique({
    where: { id: taskId },
    select: { key: true, projectId: true },
  });
  if (!task?.key) return { status: "none" };
  const projects = await loadLoggableProjects(employeeId);
  if (!projects.some((project) => project.id === task.projectId)) {
    return { status: "none" };
  }

  const requests = await prisma.connectorRequest.findMany({
    where: { connector: "GITHUB", projectId: task.projectId },
    select: { projectId: true, status: true, target: true, createdAt: true },
  });
  const repo = approvedGitHubRepos(requests).get(task.projectId);
  if (!repo) {
    console.info("[github] no approved repository for this task's project");
    return { status: "no-repo" };
  }

  const [account, employee] = await Promise.all([
    getCompanyGitHubAccount(),
    prisma.employeeProfile.findUnique({
      where: { id: employeeId },
      select: { email: true },
    }),
  ]);
  if (!account) {
    console.info("[github] the company GitHub isn't connected");
    return { status: "not-connected" };
  }
  if (!employee) return { status: "none" };

  try {
    const token = await installationToken(account.externalAccountId);
    const { since, until } = sriLankaDayRange(date);
    const params = new URLSearchParams({
      author: employee.email,
      since,
      until,
      per_page: "100",
    });
    const [owner, name] = repo.split("/");
    const response = await github(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?${params.toString()}`,
      token,
    );
    // Not one of the repositories IT picked when installing the app
    if (response.status === 404 || response.status === 403) {
      console.info("[github] the app can't read", repo, response.status);
      return { status: "not-connected" };
    }
    // An empty repository
    if (response.status === 409) return { status: "ok", commits: [] };
    if (!response.ok) {
      console.error("[github] commit list failed", response.status);
      return { status: "error" };
    }
    const commits = (await response.json()) as Parameters<
      typeof toCommitSuggestions
    >[0];
    const list = Array.isArray(commits) ? commits : [];
    const suggestions: CommitSuggestion[] = toCommitSuggestions(list, {
      email: employee.email,
      key: task.key,
      repo,
    });
    console.info(
      `[github] ${repo} ${date}: ${list.length} commits by this person, ${suggestions.length} mention ${task.key}`,
    );
    return { status: "ok", commits: suggestions };
  } catch (error) {
    if (error instanceof GitHubNotConnected) return { status: "not-connected" };
    // Never log keys or tokens: only the kind of error
    console.error(
      "[github] could not load commits",
      error instanceof Error ? error.name : typeof error,
    );
    return { status: "error" };
  }
}
