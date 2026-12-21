import { describe, expect, it } from "vitest";
import {
  approvedGitHubRepos,
  buildGitHubInstallUrl,
  mentionsKey,
  sriLankaDayRange,
  toCommitSuggestions,
} from "@/lib/connectors/github-shared";

describe("GitHub commits as notes", () => {
  it("matches the Jira key as a whole word only", () => {
    expect(mentionsKey("EDU-6 Add score summary", "EDU-6")).toBe(true);
    expect(mentionsKey("Fix rounding (edu-6)", "EDU-6")).toBe(true);
    expect(mentionsKey("EDU-61 Something else", "EDU-6")).toBe(false);
    expect(mentionsKey("XEDU-6 nope", "EDU-6")).toBe(false);
  });

  it("asks GitHub for one Sri Lanka day", () => {
    expect(sriLankaDayRange("2026-12-17")).toEqual({
      since: "2026-12-16T18:30:00Z",
      until: "2026-12-17T18:30:00Z",
    });
  });

  it("keeps the person's commits for the task, oldest first", () => {
    const commits = [
      {
        sha: "b",
        html_url: "https://github.com/o/r/commit/b",
        commit: {
          message: "EDU-6 Fix rounding on quiz score\n\nMore detail",
          author: { email: "Student1@Example.com", date: "2026-12-17T11:10:00Z" },
        },
      },
      {
        sha: "a",
        html_url: "https://github.com/o/r/commit/a",
        commit: {
          message: "EDU-6 Add score summary layout",
          author: { email: "student1@example.com", date: "2026-12-17T08:44:00Z" },
        },
      },
      {
        sha: "c",
        commit: {
          message: "EDU-1 Login form rules",
          author: { email: "student1@example.com", date: "2026-12-17T09:00:00Z" },
        },
      },
      {
        sha: "d",
        commit: {
          message: "EDU-6 Someone else's work",
          author: { email: "other@example.com", date: "2026-12-17T09:00:00Z" },
        },
      },
    ];
    expect(
      toCommitSuggestions(commits, {
        email: "student1@example.com",
        key: "EDU-6",
        repo: "o/r",
      }),
    ).toEqual([
      {
        sha: "a",
        message: "EDU-6 Add score summary layout",
        time: "2:14 pm",
        repo: "o/r",
        url: "https://github.com/o/r/commit/a",
      },
      {
        sha: "b",
        message: "EDU-6 Fix rounding on quiz score",
        time: "4:40 pm",
        repo: "o/r",
        url: "https://github.com/o/r/commit/b",
      },
    ]);
  });

  it("uses only the latest approved request per project", () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day));
    const repos = approvedGitHubRepos([
      { projectId: "p1", status: "APPROVED", target: "o/old", createdAt: at(1) },
      { projectId: "p1", status: "APPROVED", target: "o/new", createdAt: at(2) },
      { projectId: "p2", status: "APPROVED", target: "o/r", createdAt: at(1) },
      { projectId: "p2", status: "PENDING", target: "o/r2", createdAt: at(3) },
      { projectId: "p3", status: "APPROVED", target: "not a repo", createdAt: at(1) },
    ]);
    expect([...repos.entries()]).toEqual([["p1", "o/new"]]);
  });

  it("builds the install link with the state", () => {
    expect(buildGitHubInstallUrl("surge-smart-timesheet-dev", "abc")).toBe(
      "https://github.com/apps/surge-smart-timesheet-dev/installations/new?state=abc",
    );
    expect(() => buildGitHubInstallUrl("../evil", "abc")).toThrow();
  });
});
