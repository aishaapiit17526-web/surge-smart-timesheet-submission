import { describe, expect, it } from "vitest";
import { jqlForMyTasks, toJiraTasks } from "@/lib/connectors/jira-shared";

describe("Jira issues as task rows", () => {
  it("asks for open issues, and ones finished since last week", () => {
    expect(jqlForMyTasks(["EDU"], "712020:abc-123", "2026-12-14")).toBe(
      'project in ("EDU") AND assignee = "712020:abc-123" AND (statusCategory != Done OR updated >= "2026-12-14") ORDER BY key ASC',
    );
  });

  it("refuses anything that could change the query", () => {
    expect(() => jqlForMyTasks(["EDU"], 'x" OR 1=1', "2026-12-14")).toThrow();
    expect(() => jqlForMyTasks(["EDU"], "abc", '2026" OR x')).toThrow();
    expect(jqlForMyTasks(["EDU", 'X" OR'], "abc", "2026-12-14")).toContain(
      'project in ("EDU")',
    );
  });

  it("turns Jira's issues into tasks", () => {
    expect(
      toJiraTasks([
        {
          key: "EDU-1",
          fields: {
            summary: " Login page validation ",
            status: { name: "In Progress" },
            project: { key: "EDU" },
          },
        },
        { key: "EDU-6", fields: { summary: "Quiz result page" } },
        { key: "not a key", fields: { summary: "x" } },
        { key: "EDU-9", fields: { summary: "" } },
      ]),
    ).toEqual([
      { key: "EDU-1", title: "Login page validation", status: "In Progress", projectKey: "EDU" },
      { key: "EDU-6", title: "Quiz result page", status: "", projectKey: "EDU" },
    ]);
  });
});
