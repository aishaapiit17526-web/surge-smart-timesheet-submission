import { afterEach, describe, expect, it, vi } from "vitest";
import { buildJiraBoardUrl } from "@/lib/jira";

describe("buildJiraBoardUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("links to the project's board when JIRA_BASE_URL is set", () => {
    expect(buildJiraBoardUrl("EDU", "https://surge.atlassian.net")).toBe(
      "https://surge.atlassian.net/jira/software/projects/EDU/boards",
    );
  });

  it("ignores a slash at the end of the base address", () => {
    expect(buildJiraBoardUrl("EDU", "https://surge.atlassian.net//")).toBe(
      "https://surge.atlassian.net/jira/software/projects/EDU/boards",
    );
  });

  it("reads JIRA_BASE_URL from the environment by default", () => {
    vi.stubEnv("JIRA_BASE_URL", "https://surge.atlassian.net");

    expect(buildJiraBoardUrl("FIT")).toBe(
      "https://surge.atlassian.net/jira/software/projects/FIT/boards",
    );
  });

  it("gives no link when JIRA_BASE_URL is not set", () => {
    vi.stubEnv("JIRA_BASE_URL", "");

    expect(buildJiraBoardUrl("EDU")).toBeNull();
    expect(buildJiraBoardUrl("EDU", undefined)).toBeNull();
    expect(buildJiraBoardUrl("EDU", "   ")).toBeNull();
  });

  it("gives no link when the project has no Jira key", () => {
    expect(buildJiraBoardUrl(null, "https://surge.atlassian.net")).toBeNull();
    expect(buildJiraBoardUrl(" ", "https://surge.atlassian.net")).toBeNull();
  });

  it("gives no link for a base that isn't a web address", () => {
    expect(buildJiraBoardUrl("EDU", "surge.atlassian.net")).toBeNull();
    expect(buildJiraBoardUrl("EDU", "javascript:alert(1)")).toBeNull();
  });

  it("keeps an odd key from breaking out of the link", () => {
    expect(buildJiraBoardUrl("A/B?c", "https://surge.atlassian.net")).toBe(
      "https://surge.atlassian.net/jira/software/projects/A%2FB%3Fc/boards",
    );
  });
});
