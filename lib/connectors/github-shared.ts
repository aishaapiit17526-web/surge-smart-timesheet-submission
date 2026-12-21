/*
 * GitHub rules with no secrets and no database: the install link, which
 * repositories a project is approved for, and which commits are suggested
 * as notes on the timesheet. Used by the server, the pages and the tests.
 * The parts that use the app's private key are in github.ts.
 */
import { getTargetError } from "@/lib/connectors";
import { addDays } from "@/lib/timesheet/week";

/** Cookie holding the random state while IT installs the GitHub App */
export const GITHUB_STATE_COOKIE = "github_install_state";

/** Where GitHub sends IT back after installing (the app's "Setup URL") */
export function githubCallbackPath(): string {
  return "/api/connectors/github/callback";
}

/**
 * GitHub's page for installing the app on the company organisation. GitHub
 * sends `state` back unchanged to the Setup URL.
 */
export function buildGitHubInstallUrl(appSlug: string, state: string): string {
  if (!/^[a-z0-9-]{1,100}$/.test(appSlug)) throw new Error("Bad app slug");
  const url = new URL(
    `https://github.com/apps/${appSlug}/installations/new`,
  );
  url.searchParams.set("state", state);
  return url.toString();
}

/** True for "owner/repo" as typed in a GitHub request */
export function isGitHubRepo(value: unknown): value is string {
  return typeof value === "string" && getTargetError("GITHUB", value) === null;
}

/**
 * Project id -> repositories ("owner/repo"), for projects whose latest
 * GitHub request is approved. A newer pending or rejected request means it
 * isn't connected (as on the project's Connections tab).
 */
export function approvedGitHubRepos(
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
    if (request.status === "APPROVED" && isGitHubRepo(request.target)) {
      approved.set(request.projectId, request.target);
    }
  }
  return approved;
}

/**
 * One day in Sri Lanka as UTC times for GitHub's `since` and `until`:
 * "2026-12-17" -> 2026-12-16T18:30:00Z up to 2026-12-17T18:30:00Z.
 */
export function sriLankaDayRange(date: string): { since: string; until: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Not a date");
  const toUtc = (day: string) =>
    new Date(`${day}T00:00:00+05:30`).toISOString().replace(/\.\d{3}Z$/, "Z");
  return { since: toUtc(date), until: toUtc(addDays(date, 1)) };
}

/** A commit offered as a note for a grid cell */
export interface CommitSuggestion {
  sha: string;
  /** The commit message's first line, e.g. "EDU-6 Add score summary layout" */
  message: string;
  /** Time in Sri Lanka, e.g. "2:14 pm" */
  time: string;
  /** "surge-demo/edutrack" */
  repo: string;
  url: string | null;
}

/** True when the message mentions the Jira key as a whole word: EDU-6, not EDU-61 */
export function mentionsKey(message: string, key: string): boolean {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}(?![0-9])`, "i").test(message);
}

/**
 * GitHub's commit list -> suggestions: only commits by this email that
 * mention the task's Jira key, oldest first, without duplicates.
 */
export function toCommitSuggestions(
  commits: {
    sha?: string;
    html_url?: string;
    commit?: {
      message?: string;
      author?: { email?: string; date?: string } | null;
    };
  }[],
  options: { email: string; key: string; repo: string },
): CommitSuggestion[] {
  const email = options.email.trim().toLowerCase();
  const seen = new Set<string>();
  const out: (CommitSuggestion & { at: number })[] = [];
  for (const item of commits) {
    const message = item.commit?.message?.split("\n")[0]?.trim() ?? "";
    const author = item.commit?.author;
    if (!item.sha || !message || !author?.date) continue;
    if (author.email?.trim().toLowerCase() !== email) continue;
    if (!mentionsKey(message, options.key)) continue;
    if (seen.has(item.sha)) continue;
    seen.add(item.sha);
    const at = Date.parse(author.date);
    if (!Number.isFinite(at)) continue;
    out.push({
      sha: item.sha,
      message: message.slice(0, 200),
      time: new Date(at)
        .toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          timeZone: "Asia/Colombo",
        })
        .toLowerCase(),
      repo: options.repo,
      url: item.html_url?.startsWith("https://github.com/") ? item.html_url : null,
      at,
    });
  }
  return out
    .sort((a, b) => a.at - b.at)
    .map((item) => ({
      sha: item.sha,
      message: item.message,
      time: item.time,
      repo: item.repo,
      url: item.url,
    }));
}

/** What the hours form says about GitHub suggestions */
export type CommitSuggestionsResult =
  | { status: "ok"; commits: CommitSuggestion[] }
  /** GitHub isn't set up, or the task has no Jira key: nothing to say */
  | { status: "none" }
  /** The task's project has no approved GitHub repository */
  | { status: "no-repo" }
  | { status: "not-connected" }
  | { status: "error" };
