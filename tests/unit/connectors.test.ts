import { describe, expect, it } from "vitest";
import { SystemRole } from "@/generated/prisma/enums";
import {
  ALREADY_APPROVED_ERROR,
  ALREADY_PENDING_ERROR,
  canReviewConnectorRequests,
  describeRequest,
  formatRequestPhrase,
  formatRequestTime,
  getConnectionsAccess,
  getConnectionState,
  getNewRequestError,
  getReasonError,
  getTargetError,
  normalizeTarget,
  parseStatusParam,
  pickLatestPerConnector,
  REASON_ERRORS,
  TARGET_ERRORS,
  type LatestRequest,
} from "@/lib/connectors";
import {
  rejectRequestSchema,
  requestAccessSchema,
  toFormErrors,
} from "@/lib/validation/connectors";

const text = (length: number) => "a".repeat(length);

describe("GitHub repository (owner/repo)", () => {
  it.each([
    "surge-demo/edutrack-web",
    "a/b",
    "Surge/EduTrack.Web",
    "surge-demo/edutrack_web-2",
    "surge/.github",
  ])("accepts %s", (target) => {
    expect(getTargetError("GITHUB", target)).toBeNull();
  });

  it("asks for it when empty", () => {
    expect(getTargetError("GITHUB", "")).toBe(TARGET_ERRORS.githubMissing);
  });

  it.each([
    "surge-demo",
    "surge-demo/",
    "/edutrack-web",
    "surge-demo/edutrack-web/issues",
    "-surge/edutrack",
    "surge-/edutrack",
    "surge--demo/edutrack",
    "surge_demo/edutrack",
    "surge demo/edutrack",
    "surge/edu track",
    "surge/..",
    `${text(40)}/repo`,
    `owner/${text(101)}`,
  ])("rejects %s", (target) => {
    expect(getTargetError("GITHUB", target)).toBe(TARGET_ERRORS.githubInvalid);
  });

  it("turns a pasted GitHub address into owner/repo", () => {
    expect(
      normalizeTarget(
        "GITHUB",
        "  https://github.com/surge-demo/edutrack-web.git/ ",
      ),
    ).toBe("surge-demo/edutrack-web");
    expect(normalizeTarget("GITHUB", "github.com/a/b")).toBe("a/b");
    // Only the address is tidied; the name itself is kept as typed
    expect(normalizeTarget("GITHUB", "Surge/EduTrack")).toBe("Surge/EduTrack");
  });
});

describe("Jira project key", () => {
  it.each(["EDU", "FIT", "AB", "FIT2", "A1B2C3D4E5", "ABCDEFGHIJ"])(
    "accepts %s",
    (key) => {
      expect(getTargetError("JIRA", key)).toBeNull();
    },
  );

  it("asks for it when empty", () => {
    expect(getTargetError("JIRA", "")).toBe(TARGET_ERRORS.jiraMissing);
  });

  it.each(["E", "2EDU", "ABCDEFGHIJK", "ED-U", "ED U", "edu"])(
    "rejects %s",
    (key) => {
      expect(getTargetError("JIRA", key)).toBe(TARGET_ERRORS.jiraInvalid);
    },
  );

  it("is written in capitals", () => {
    expect(normalizeTarget("JIRA", " edu ")).toBe("EDU");
    expect(getTargetError("JIRA", normalizeTarget("JIRA", "fit2"))).toBeNull();
  });
});

describe("reasons (10 to 500 characters)", () => {
  it.each([
    [0, REASON_ERRORS.requestMissing],
    [9, REASON_ERRORS.requestShort],
    [10, null],
    [500, null],
    [501, REASON_ERRORS.tooLong],
  ])("a request reason of %i characters", (length, expected) => {
    expect(getReasonError(text(length), "request")).toBe(expected);
  });

  it.each([
    [0, REASON_ERRORS.rejectionMissing],
    [9, REASON_ERRORS.rejectionShort],
    [10, null],
    [500, null],
    [501, REASON_ERRORS.tooLong],
  ])("a rejection reason of %i characters", (length, expected) => {
    expect(getReasonError(text(length), "rejection")).toBe(expected);
  });

  it("counts an emoji as one character", () => {
    expect(getReasonError("👍".repeat(10), "request")).toBeNull();
  });
});

describe("requestAccessSchema (what the server checks)", () => {
  const valid = {
    projectId: "project-1",
    connector: "GITHUB",
    target: " https://github.com/surge-demo/edutrack-web ",
    reason: "  So pull requests can go on timesheets.  ",
  };

  it("tidies the target and reason", () => {
    const parsed = requestAccessSchema.safeParse(valid);
    expect(parsed.success && parsed.data).toEqual({
      projectId: "project-1",
      connector: "GITHUB",
      target: "surge-demo/edutrack-web",
      reason: "So pull requests can go on timesheets.",
    });
  });

  it("puts each problem under its field", () => {
    const parsed = requestAccessSchema.safeParse({
      ...valid,
      connector: "JIRA",
      target: "e",
      reason: "   short  ",
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(toFormErrors(parsed.error)).toEqual({
      ok: false,
      errors: {
        target: TARGET_ERRORS.jiraInvalid,
        reason: REASON_ERRORS.requestShort,
      },
    });
  });

  it.each(["OUTLOOK", "SLACK", ""])(
    "refuses the connector %j with a general error",
    (connector) => {
      const parsed = requestAccessSchema.safeParse({ ...valid, connector });
      expect(parsed.success).toBe(false);
      if (parsed.success) return;
      const result = toFormErrors(parsed.error);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error).toBeTruthy();
    },
  );

  it("needs a project", () => {
    expect(
      requestAccessSchema.safeParse({ ...valid, projectId: " " }).success,
    ).toBe(false);
  });
});

describe("rejectRequestSchema", () => {
  it("needs a reason of at least 10 characters", () => {
    const parsed = rejectRequestSchema.safeParse({
      requestId: "r1",
      reason: " too short ",
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0].message).toBe(REASON_ERRORS.rejectionShort);
  });

  it("accepts a trimmed reason up to 500 characters", () => {
    const parsed = rejectRequestSchema.safeParse({
      requestId: "r1",
      reason: `  ${text(500)}  `,
    });
    expect(parsed.success && parsed.data.reason).toBe(text(500));
    expect(
      rejectRequestSchema.safeParse({ requestId: "r1", reason: text(501) })
        .success,
    ).toBe(false);
  });
});

describe("who can see and request connections", () => {
  const project = { departmentId: "technology", managerId: "pm" };

  it("lets the project's own PM see and request", () => {
    expect(
      getConnectionsAccess({ id: "pm", ledDepartmentId: null }, project),
    ).toEqual({ canView: true, canRequest: true });
  });

  it("shows the Department Head of the project's department, read-only", () => {
    expect(
      getConnectionsAccess(
        { id: "head", ledDepartmentId: "technology" },
        project,
      ),
    ).toEqual({ canView: true, canRequest: false });
  });

  it("gives nothing to the head of another department", () => {
    expect(
      getConnectionsAccess({ id: "head", ledDepartmentId: "design" }, project),
    ).toEqual({ canView: false, canRequest: false });
  });

  it("gives nothing to team members or anyone else", () => {
    expect(
      getConnectionsAccess({ id: "member", ledDepartmentId: null }, project),
    ).toEqual({ canView: false, canRequest: false });
  });

  it("gives nothing to the PM of a different project", () => {
    expect(
      getConnectionsAccess(
        { id: "other-pm", ledDepartmentId: null },
        { ...project, managerId: "pm" },
      ),
    ).toEqual({ canView: false, canRequest: false });
  });
});

describe("who can review requests", () => {
  it.each(Object.values(SystemRole))("%s", (role) => {
    expect(canReviewConnectorRequests(role)).toBe(role === "IT_ADMIN");
  });
});

describe("a project's connection", () => {
  const at = (day: number) =>
    new Date(`2026-12-${String(day).padStart(2, "0")}T04:00:00Z`);
  const request = (overrides: Partial<LatestRequest>): LatestRequest => ({
    status: "PENDING",
    target: "EDU",
    createdAt: at(10),
    decidedAt: null,
    decidedByName: null,
    rejectionReason: null,
    ...overrides,
  });

  it("is not connected without a request", () => {
    expect(getConnectionState(null)).toEqual({ kind: "none" });
  });

  it("follows the latest request's status", () => {
    expect(getConnectionState(request({})).kind).toBe("pending");
    expect(
      getConnectionState(
        request({ status: "APPROVED", decidedAt: at(11), decidedByName: "IT" }),
      ),
    ).toEqual({
      kind: "approved",
      target: "EDU",
      decidedAt: at(11),
      decidedByName: "IT",
    });
    expect(
      getConnectionState(
        request({ status: "REJECTED", rejectionReason: "Not this one, sorry" }),
      ),
    ).toMatchObject({
      kind: "rejected",
      rejectionReason: "Not this one, sorry",
    });
  });

  it("uses the newest request for each tool", () => {
    const rows = [
      { connector: "GITHUB" as const, createdAt: at(5), id: "old" },
      { connector: "JIRA" as const, createdAt: at(6), id: "jira" },
      { connector: "GITHUB" as const, createdAt: at(9), id: "new" },
      { connector: "OUTLOOK" as const, createdAt: at(12), id: "outlook" },
    ];
    const latest = pickLatestPerConnector(rows);
    expect(latest.GITHUB?.id).toBe("new");
    expect(latest.JIRA?.id).toBe("jira");
    expect(Object.keys(latest).sort()).toEqual(["GITHUB", "JIRA"]);
  });

  it("allows a new request only when not connected, or after a rejection", () => {
    expect(getNewRequestError("JIRA", { kind: "none" })).toBeNull();
    expect(
      getNewRequestError(
        "GITHUB",
        getConnectionState(request({ status: "REJECTED" })),
      ),
    ).toBeNull();
    expect(getNewRequestError("GITHUB", getConnectionState(request({})))).toBe(
      ALREADY_PENDING_ERROR("GITHUB"),
    );
    expect(
      getNewRequestError(
        "JIRA",
        getConnectionState(request({ status: "APPROVED" })),
      ),
    ).toBe(ALREADY_APPROVED_ERROR("JIRA"));
  });
});

describe("wording", () => {
  it("describes a request like the design", () => {
    expect(describeRequest("JIRA", "FIT")).toBe("Jira · Project FIT");
    expect(describeRequest("GITHUB", "surge-demo/edutrack-web")).toBe(
      "GitHub · surge-demo/edutrack-web",
    );
  });

  it("explains a waiting request in friendly words", () => {
    expect(ALREADY_PENDING_ERROR("GITHUB")).toMatch(/already waiting for IT/);
  });
});

describe("request times (Sri Lanka time)", () => {
  // 19 Dec 2026, 11:30 in Colombo
  const now = new Date("2026-12-19T06:00:00Z");

  it.each([
    ["2026-12-19T04:44:00Z", "Today, 10:14"],
    ["2026-12-18T18:31:00Z", "Today, 00:01"],
    ["2026-12-18T18:29:00Z", "Yesterday"],
    ["2026-12-10T04:00:00Z", "10 Dec"],
    ["2025-12-10T04:00:00Z", "10 Dec 2025"],
  ])("%s is %s", (date, expected) => {
    expect(formatRequestTime(new Date(date), now)).toBe(expected);
  });

  it("reads well in a sentence", () => {
    expect(formatRequestPhrase(new Date("2026-12-19T04:44:00Z"), now)).toBe(
      "today, 10:14",
    );
    expect(formatRequestPhrase(new Date("2026-12-18T04:00:00Z"), now)).toBe(
      "yesterday",
    );
    expect(formatRequestPhrase(new Date("2026-12-10T04:00:00Z"), now)).toBe(
      "on 10 Dec",
    );
  });
});

describe("the status tab in the address", () => {
  it.each([
    ["pending", "PENDING"],
    ["approved", "APPROVED"],
    ["rejected", "REJECTED"],
    [["rejected", "approved"], "REJECTED"],
    [undefined, "PENDING"],
    ["APPROVED", "PENDING"],
    ["everything", "PENDING"],
  ])("?status=%j shows %s", (value, expected) => {
    expect(parseStatusParam(value)).toBe(expected);
  });
});
