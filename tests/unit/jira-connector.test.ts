import { describe, expect, it } from "vitest";
import {
  JIRA_SCOPES,
  approvedProjectKeys,
  buildJiraAuthorizeUrl,
  isJiraIssueKey,
  isJiraProjectKey,
  jiraRedirectUri,
  jiraSourceRef,
  jqlForWeek,
  toSuggestions,
} from "@/lib/connectors/jira-shared";
import { decryptToken, encryptToken } from "@/lib/crypto";

// A made-up 32-byte key, for these tests only
const KEY = Buffer.alloc(32, 7).toString("base64");

describe("token encryption", () => {
  it("gets the same token back", () => {
    const stored = encryptToken("my-secret-token", KEY);
    expect(stored).not.toContain("my-secret-token");
    expect(decryptToken(stored, KEY)).toBe("my-secret-token");
  });

  it("encrypts the same token differently each time", () => {
    expect(encryptToken("same", KEY)).not.toBe(encryptToken("same", KEY));
  });

  it("refuses a changed token or the wrong key", () => {
    const stored = encryptToken("my-secret-token", KEY);
    const parts = stored.split(":");
    parts[3] = Buffer.from("something else").toString("base64");
    expect(() => decryptToken(parts.join(":"), KEY)).toThrow();

    const otherKey = Buffer.alloc(32, 9).toString("base64");
    expect(() => decryptToken(stored, otherKey)).toThrow();
  });

  it("refuses a key that isn't 32 bytes", () => {
    expect(() => encryptToken("x", "too-short")).toThrow(/32 random bytes/);
  });
});

describe("Jira connector", () => {
  it("builds Atlassian's consent URL", () => {
    const url = new URL(
      buildJiraAuthorizeUrl(
        "client-123",
        jiraRedirectUri("http://localhost:3000"),
        "state-abc",
      ),
    );
    expect(url.origin + url.pathname).toBe(
      "https://auth.atlassian.com/authorize",
    );
    expect(url.searchParams.get("audience")).toBe("api.atlassian.com");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/connectors/jira/callback",
    );
    expect(url.searchParams.get("state")).toBe("state-abc");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("scope")).toBe(JIRA_SCOPES.join(" "));
  });

  it("asks Jira for my issues updated in the week", () => {
    expect(jqlForWeek("2026-12-14", ["EDU", "FIT"])).toBe(
      'project in ("EDU", "FIT") AND assignee = currentUser() AND updated >= "2026-12-14" AND updated < "2026-12-21" ORDER BY updated DESC',
    );
  });

  it("leaves anything that isn't a project key out of the query", () => {
    expect(jqlForWeek("2026-12-14", ["EDU", 'X") OR (1=1'])).toContain(
      'project in ("EDU")',
    );
    expect(isJiraProjectKey("EDU")).toBe(true);
    expect(isJiraProjectKey("edu")).toBe(false);
    expect(isJiraProjectKey("E")).toBe(false);
  });

  it("uses each project's latest Jira request", () => {
    const day = (d: number) => new Date(2026, 11, d);
    expect(
      approvedProjectKeys([
        // EDU: approved
        {
          projectId: "edu",
          status: "APPROVED",
          target: "EDU",
          createdAt: day(1),
        },
        // FIT: approved, then a newer request is waiting, so not connected
        {
          projectId: "fit",
          status: "APPROVED",
          target: "FIT",
          createdAt: day(2),
        },
        {
          projectId: "fit",
          status: "PENDING",
          target: "FIT2",
          createdAt: day(5),
        },
        // HR: rejected
        {
          projectId: "hr",
          status: "REJECTED",
          target: "HR",
          createdAt: day(3),
        },
      ]),
    ).toEqual(["EDU"]);
  });

  it("turns Jira issues into suggestions", () => {
    const suggestions = toSuggestions(
      [
        {
          key: "EDU-1",
          fields: {
            summary: "Login page validation",
            status: { name: "In Progress" },
          },
        },
        { key: "EDU-2" },
      ],
      "https://chanuli-timesheet.atlassian.net/",
    );
    expect(suggestions[0]).toEqual({
      key: "EDU-1",
      summary: "Login page validation",
      status: "In Progress",
      url: "https://chanuli-timesheet.atlassian.net/browse/EDU-1",
    });
    expect(suggestions[1]).toEqual({
      key: "EDU-2",
      summary: "",
      status: "",
      url: "https://chanuli-timesheet.atlassian.net/browse/EDU-2",
    });
    // No site set: no link
    expect(toSuggestions([{ key: "EDU-3" }], undefined)[0].url).toBeNull();
  });

  it("only accepts real-looking issue keys", () => {
    expect(isJiraIssueKey("EDU-12")).toBe(true);
    expect(isJiraIssueKey("FIT_2-3")).toBe(true);
    expect(isJiraIssueKey("edu-12")).toBe(false);
    expect(isJiraIssueKey("EDU-12; DROP TABLE")).toBe(false);
    expect(isJiraIssueKey(12)).toBe(false);
  });

  it("names a Jira entry by issue, day and start time", () => {
    expect(jiraSourceRef("EDU-12", "2026-12-18", "09:00")).toBe(
      "EDU-12@2026-12-18T09:00",
    );
  });
});
