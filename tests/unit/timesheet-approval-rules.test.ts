import { describe, expect, it } from "vitest";
import {
  APPROVAL_RULES,
  type ApprovalRules,
} from "@/lib/timesheet/approval-rules";
import {
  planApprovalRoute,
  type RoutingInput,
  type RoutingPerson,
} from "@/lib/timesheet/approval-routing";
import {
  blocksBulkApproval,
  canRecall,
  canonicalEntries,
  dailyRecordedHours,
  deriveWorkflowStatus,
  entriesInScope,
  finalPrerequisites,
  finalStatusFor,
  isFullyApproved,
  isOverdue,
  isResubmitted,
  longDays,
  workingDaysBetween,
  type StepState,
} from "@/lib/timesheet/approval-status";

// People from the demo seed
const person = (id: string, isActive = true): RoutingPerson => ({ id, name: id, isActive });
const RUWAN = person("ruwan"); // Head of Technology
const THARUSHI = person("tharushi"); // PM of EduTrack
const DINUKA = person("dinuka"); // PM of FitPulse
const NADEESHA = person("nadeesha"); // Head of Design (another department)
const SENIOR = person("senior");
const HR_HEAD = person("hr-head");

const EDU = { id: "edu", name: "EduTrack", manager: THARUSHI };
const FIT = { id: "fit", name: "FitPulse", manager: DINUKA };
const DESIGN_SYS = { id: "ds", name: "Design System", manager: NADEESHA };

function input(
  overrides: Omit<Partial<RoutingInput>, "submitter"> & { submitter?: string } = {},
): RoutingInput {
  const { submitter = "kavindu", ...rest } = overrides;
  return {
    submitter: { id: submitter, name: submitter },
    department: { id: "tech", name: "Technology", head: RUWAN },
    seniorReviewer: SENIOR,
    projects: [],
    hasInternalHours: false,
    dailyHours: { "2026-12-07": 8 },
    hrReviewerIds: ["dilini"],
    ...rest,
  };
}

const summary = (steps: ReturnType<typeof planApprovalRoute>) =>
  steps.map((s) => `${s.scopeKey}>${s.reviewerId ?? "-"}:${s.reviewerRole}`);

describe("approval routing: the 11 rules in the hierarchy PDF", () => {
  it("1. one project: the PM decides alone, no Department Head step", () => {
    expect(summary(planApprovalRoute(input({ projects: [EDU] })))).toEqual([
      "project:edu>tharushi:PROJECT_MANAGER",
    ]);
  });

  it("2. several projects: each PM in parallel, then the Department Head", () => {
    expect(summary(planApprovalRoute(input({ projects: [FIT, EDU] })))).toEqual([
      "project:edu>tharushi:PROJECT_MANAGER",
      "project:fit>dinuka:PROJECT_MANAGER",
      "final>ruwan:DEPARTMENT_HEAD",
    ]);
  });

  it("3. two projects with the same PM: one step per project, then the Department Head", () => {
    const EDU2 = { id: "edu2", name: "EduTrack Mobile", manager: THARUSHI };
    expect(summary(planApprovalRoute(input({ projects: [EDU, EDU2] })))).toEqual([
      "project:edu>tharushi:PROJECT_MANAGER",
      "project:edu2>tharushi:PROJECT_MANAGER",
      "final>ruwan:DEPARTMENT_HEAD",
    ]);
  });

  it("4. projects in another department: their PMs, then the employee's home Department Head", () => {
    expect(summary(planApprovalRoute(input({ projects: [EDU, DESIGN_SYS] })))).toEqual([
      "project:ds>nadeesha:PROJECT_MANAGER",
      "project:edu>tharushi:PROJECT_MANAGER",
      "final>ruwan:DEPARTMENT_HEAD",
    ]);
  });

  it("5. internal work only: the Department Head, one decision", () => {
    expect(summary(planApprovalRoute(input({ hasInternalHours: true })))).toEqual([
      "internal>ruwan:DEPARTMENT_HEAD",
    ]);
  });

  it("5b. a project plus internal work: PM and Department Head, then the Department Head's final review", () => {
    expect(
      summary(planApprovalRoute(input({ projects: [EDU], hasInternalHours: true }))),
    ).toEqual([
      "project:edu>tharushi:PROJECT_MANAGER",
      "internal>ruwan:DEPARTMENT_HEAD",
      "final>ruwan:DEPARTMENT_HEAD",
    ]);
  });

  it("6. a PM on their own project: the Department Head, one decision", () => {
    const steps = planApprovalRoute(input({ submitter: "tharushi", projects: [EDU] }));
    expect(summary(steps)).toEqual(["project:edu>ruwan:DEPARTMENT_HEAD"]);
    expect(steps[0].note).toMatch(/You manage EduTrack/);
  });

  it("7. a PM managing two projects: the Department Head reviews both, no duplicate final step", () => {
    const EDU2 = { id: "edu2", name: "EduTrack Mobile", manager: THARUSHI };
    expect(
      summary(planApprovalRoute(input({ submitter: "tharushi", projects: [EDU, EDU2] }))),
    ).toEqual(["project:edu>ruwan:DEPARTMENT_HEAD", "project:edu2>ruwan:DEPARTMENT_HEAD"]);
  });

  it("8. PM on A and developer on B: Department Head for A, B's PM for B, Department Head final", () => {
    expect(
      summary(planApprovalRoute(input({ submitter: "tharushi", projects: [EDU, FIT] }))),
    ).toEqual([
      "project:edu>ruwan:DEPARTMENT_HEAD",
      "project:fit>dinuka:PROJECT_MANAGER",
      "final>ruwan:DEPARTMENT_HEAD",
    ]);
  });

  it("9. a Department Head: the designated senior reviewer, one decision", () => {
    expect(
      summary(
        planApprovalRoute(input({ submitter: "ruwan", projects: [EDU], hasInternalHours: true })),
      ),
    ).toEqual(["final>senior:SENIOR_REVIEWER"]);
  });

  it("10. an HR employee: the HR Department Head", () => {
    expect(
      summary(
        planApprovalRoute(
          input({
            submitter: "dilini",
            department: { id: "hr", name: "Human Resources", head: HR_HEAD },
            hasInternalHours: true,
          }),
        ),
      ),
    ).toEqual(["internal>hr-head:DEPARTMENT_HEAD"]);
  });

  it("11. the HR Department Head: the designated senior reviewer", () => {
    expect(
      summary(
        planApprovalRoute(
          input({
            submitter: "hr-head",
            department: { id: "hr", name: "Human Resources", head: HR_HEAD },
            hasInternalHours: true,
          }),
        ),
      ),
    ).toEqual(["final>senior:SENIOR_REVIEWER"]);
  });
});

describe("approval routing: never self-approval, never a silent bypass", () => {
  const cases: [string, RoutingInput][] = [
    ["PM", input({ submitter: "tharushi", projects: [EDU, FIT], hasInternalHours: true })],
    ["Department Head", input({ submitter: "ruwan", projects: [EDU] })],
    ["employee", input({ projects: [EDU, FIT, DESIGN_SYS], hasInternalHours: true })],
  ];
  it.each(cases)("no %s is ever their own reviewer", (_, routing) => {
    for (const step of planApprovalRoute(routing)) {
      expect(step.reviewerId).not.toBe(routing.submitter.id);
    }
  });

  it("a department with no head is a routing issue, not an approval", () => {
    const steps = planApprovalRoute(
      input({ department: { id: "hr", name: "Human Resources", head: null }, hasInternalHours: true }),
    );
    expect(steps).toHaveLength(1);
    expect(steps[0].reviewerId).toBeNull();
    expect(steps[0].issue).toMatch(/Human Resources has no Department Head/);
  });

  it("a deactivated PM or Department Head is a routing issue", () => {
    const gone = { ...EDU, manager: person("tharushi", false) };
    const steps = planApprovalRoute(
      input({ department: { id: "tech", name: "Technology", head: person("ruwan", false) }, projects: [gone, FIT] }),
    );
    expect(steps.find((s) => s.scopeKey === "project:edu")?.issue).toMatch(/deactivated/);
    expect(steps.find((s) => s.scopeKey === "final")?.issue).toMatch(/deactivated/);
    expect(steps.find((s) => s.scopeKey === "project:fit")?.issue).toBeNull();
  });

  it("a Department Head without a configured senior reviewer gets a routing issue", () => {
    const [step] = planApprovalRoute(input({ submitter: "ruwan", seniorReviewer: null, hasInternalHours: true }));
    expect(step.reviewerId).toBeNull();
    expect(step.issue).toMatch(/No senior reviewer is set up/);
  });

  it("a senior reviewer set to the Department Head themselves is refused", () => {
    const [step] = planApprovalRoute(
      input({ submitter: "ruwan", seniorReviewer: RUWAN, hasInternalHours: true }),
    );
    expect(step.reviewerId).toBeNull();
  });
});

describe("HR responsibilities (configurable)", () => {
  const rules = (overrides: Partial<ApprovalRules>): ApprovalRules => ({ ...APPROVAL_RULES, ...overrides });

  it("by default HR doesn't review normal timesheets (the proposed refinement)", () => {
    const steps = planApprovalRoute(input({ projects: [EDU], dailyHours: { d: 14 } }));
    expect(steps.some((s) => s.kind === "EXCEPTION")).toBe(false);
  });

  it("can switch back to the original backlog: HR reviews every timesheet", () => {
    const steps = planApprovalRoute(input({ projects: [EDU] }), rules({ hrReview: "EVERY_TIMESHEET" }));
    expect(steps.at(-1)).toMatchObject({ kind: "EXCEPTION", reviewerRole: "HR", reviewerId: null, issue: null });
  });

  it("an HR exception rule adds an HR step only when it triggers, never for HR's own hours", () => {
    const strict = rules({ hrExceptionDailyHours: 12 });
    expect(planApprovalRoute(input({ projects: [EDU], dailyHours: { d: 11 } }), strict).some((s) => s.kind === "EXCEPTION")).toBe(false);
    const flagged = planApprovalRoute(input({ projects: [EDU], dailyHours: { d: 13 } }), strict);
    expect(flagged.at(-1)?.kind).toBe("EXCEPTION");
    const own = planApprovalRoute(input({ submitter: "dilini", projects: [EDU], dailyHours: { d: 13 } }), strict);
    expect(own.at(-1)?.issue).toMatch(/no other active HR employee/);
  });
});

// ---------------------------------------------------------------------------

const step = (
  id: string,
  kind: StepState["kind"],
  status: StepState["status"],
  reviewerId: string | null = id,
  extra: Partial<StepState> = {},
): StepState => ({
  id,
  kind,
  scopeKey: kind === "PROJECT" ? `project:${id}` : kind.toLowerCase(),
  projectId: kind === "PROJECT" ? id : null,
  reviewerId,
  reviewerRole: kind === "PROJECT" ? "PROJECT_MANAGER" : "DEPARTMENT_HEAD",
  status,
  issue: null,
  ...extra,
});

describe("workflow status and the final review", () => {
  it("the final review waits for every project review", () => {
    const steps = [step("a", "PROJECT", "APPROVED"), step("b", "PROJECT", "PENDING"), step("f", "FINAL", "WAITING", "head")];
    expect(finalStatusFor(steps)).toBe("WAITING");
    expect(deriveWorkflowStatus({ status: "SUBMITTED", submissionVersion: 1, hasReturns: false, steps })).toBe("PARTIALLY_APPROVED");
    steps[1].status = "APPROVED";
    expect(finalStatusFor(steps)).toBe("PENDING");
  });

  it("rule 8: the final reviewer's own project step is not a prerequisite (one combined decision)", () => {
    const steps = [step("a", "PROJECT", "PENDING", "head"), step("b", "PROJECT", "APPROVED", "pm"), step("f", "FINAL", "WAITING", "head")];
    expect(finalPrerequisites(steps).map((s) => s.id)).toEqual(["b"]);
    expect(finalStatusFor(steps)).toBe("PENDING");
  });

  it("partial approval: one project sent back doesn't reject the week", () => {
    const steps = [
      step("a", "PROJECT", "APPROVED"),
      step("b", "PROJECT", "CHANGES_REQUESTED"),
      step("c", "PROJECT", "PENDING"),
      step("f", "FINAL", "WAITING", "head"),
    ];
    expect(deriveWorkflowStatus({ status: "SUBMITTED", submissionVersion: 1, hasReturns: true, steps })).toBe("CHANGES_REQUESTED");
    expect(steps[0].status).toBe("APPROVED");
    expect(finalStatusFor(steps)).toBe("WAITING");
    expect(isFullyApproved(steps)).toBe(false);
  });

  it("names every workflow state", () => {
    const s = (status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED", steps: StepState[], v = 1, hasReturns = false) =>
      deriveWorkflowStatus({ status, submissionVersion: v, hasReturns, steps });
    expect(s("DRAFT", [])).toBe("DRAFT");
    expect(s("SUBMITTED", [])).toBe("NOT_ROUTED");
    expect(s("SUBMITTED", [step("a", "PROJECT", "PENDING")])).toBe("PENDING_PROJECT_REVIEW");
    expect(s("SUBMITTED", [step("i", "INTERNAL", "PENDING")])).toBe("PENDING_REVIEW");
    expect(s("SUBMITTED", [step("a", "PROJECT", "PENDING")], 2, true)).toBe("RESUBMITTED");
    expect(s("SUBMITTED", [step("a", "PROJECT", "APPROVED"), step("f", "FINAL", "PENDING", "head")])).toBe("PENDING_FINAL_REVIEW");
    expect(s("SUBMITTED", [step("a", "PROJECT", "APPROVED"), step("h", "EXCEPTION", "PENDING", null)])).toBe("PENDING_EXCEPTION_REVIEW");
    expect(s("SUBMITTED", [step("a", "PROJECT", "PENDING", null, { issue: "No PM" })])).toBe("ROUTING_ISSUE");
    expect(s("APPROVED", [step("a", "PROJECT", "APPROVED")])).toBe("APPROVED");
    expect(s("REJECTED", [])).toBe("SENT_BACK");
  });

  it("a week recalled and submitted again isn't \"Resubmitted\": nobody asked for changes", () => {
    const steps = [step("a", "PROJECT", "PENDING")];
    expect(isResubmitted({ submissionVersion: 2, hasReturns: false })).toBe(false);
    expect(deriveWorkflowStatus({ status: "SUBMITTED", submissionVersion: 2, hasReturns: false, steps })).toBe("PENDING_PROJECT_REVIEW");
    expect(isResubmitted({ submissionVersion: 2, hasReturns: true })).toBe(true);
    // Changes requested, not submitted again yet
    expect(isResubmitted({ submissionVersion: 1, hasReturns: true })).toBe(false);
  });

  it("superseded steps don't count", () => {
    const steps = [step("a", "PROJECT", "APPROVED"), step("b", "PROJECT", "SUPERSEDED")];
    expect(isFullyApproved(steps)).toBe(true);
  });
});

describe("recall", () => {
  type Week = Parameters<typeof canRecall>[0];
  const at = new Date("2026-12-14T06:00:00Z");
  const waiting: Week["steps"] = [
    { status: "PENDING", decidedAt: null },
    { status: "PENDING", decidedAt: null },
    { status: "WAITING", decidedAt: null },
  ];
  const week = (overrides: Partial<Week> = {}): Week => ({
    status: "SUBMITTED",
    steps: waiting,
    hasReturns: false,
    submittedFrom: "DRAFT",
    ...overrides,
  });

  it("is allowed only within 24 hours of submitting", () => {
    const submittedAt = new Date("2026-12-14T06:00:00Z");
    expect(canRecall(week({ submittedAt, now: new Date("2026-12-15T05:59:00Z") }))).toBe(true);
    expect(canRecall(week({ submittedAt, now: new Date("2026-12-15T06:01:00Z") }))).toBe(false);
  });

  it("is allowed while no reviewer has acted", () => {
    expect(canRecall(week())).toBe(true);
    // Submitted before submissions were written to the history
    expect(canRecall(week({ steps: [], submittedFrom: null }))).toBe(true);
  });

  it("is allowed again after a recall and a second submission", () => {
    // The first round's step for a project that left the week since
    expect(canRecall(week({ steps: [...waiting, { status: "SUPERSEDED", decidedAt: null }] }))).toBe(true);
  });

  it("is refused after one of several reviewers approves", () => {
    expect(canRecall(week({ steps: [{ status: "APPROVED", decidedAt: at }, ...waiting] }))).toBe(false);
    // Also when that approval was superseded later
    expect(canRecall(week({ steps: [{ status: "SUPERSEDED", decidedAt: at }, ...waiting] }))).toBe(false);
  });

  it("is refused after a change request, and after the corrections are resubmitted", () => {
    expect(canRecall(week({ steps: [{ status: "CHANGES_REQUESTED", decidedAt: at }, ...waiting], hasReturns: true }))).toBe(false);
    // Resubmitting opens every step again, but the returned entries stay on record
    expect(canRecall(week({ hasReturns: true }))).toBe(false);
  });

  it("is refused when the whole week was sent back before it was submitted", () => {
    expect(canRecall(week({ submittedFrom: "REJECTED" }))).toBe(false);
  });

  it("is refused when the week is approved, sent back or a draft", () => {
    for (const status of ["APPROVED", "REJECTED", "DRAFT"] as const) {
      expect(canRecall(week({ status }))).toBe(false);
    }
  });
});

describe("warnings", () => {
  it("long day: the total across projects counts, even when no project is over 10 h", () => {
    const daily = dailyRecordedHours([
      { date: "2026-12-07", hours: 7 },
      { date: "2026-12-07", hours: 5 },
      { date: "2026-12-08", hours: 10 },
    ]);
    expect(daily["2026-12-07"]).toBe(12);
    expect(longDays(daily)).toEqual(["2026-12-07"]);
  });

  it("the threshold is configurable", () => {
    expect(longDays({ d: 9 }, { ...APPROVAL_RULES, longDayHours: 8 })).toEqual(["d"]);
  });

  it("overdue counts working days in Sri Lanka", () => {
    const friday = new Date("2026-12-11T12:00:00Z"); // Fri 17:30 Colombo
    expect(workingDaysBetween(friday, new Date("2026-12-15T06:00:00Z"))).toBe(2); // Mon, Tue
    expect(isOverdue(friday, new Date("2026-12-15T06:00:00Z"))).toBe(false);
    expect(isOverdue(friday, new Date("2026-12-16T06:00:00Z"))).toBe(true);
    expect(isOverdue(null, new Date())).toBe(false);
  });

  it("bulk approval skips weeks with warnings that need a look, but not an overdue review or a long day", () => {
    expect(blocksBulkApproval(["OVERDUE"])).toBe(false);
    expect(blocksBulkApproval(["LONG_DAY"])).toBe(false);
    for (const code of ["RESUBMITTED", "ROUTING_ISSUE", "EXCEPTION"] as const) {
      expect(blocksBulkApproval([code])).toBe(true);
    }
  });
});

describe("scopes and fingerprints", () => {
  const entries = [
    { id: "1", projectId: "edu", date: "2026-12-07", startTime: "09:00", endTime: "12:00", hours: 3, title: "A", description: "", },
    { id: "2", projectId: "fit", date: "2026-12-07", startTime: "13:30", endTime: "17:00", hours: 3.5, title: "B", description: "" },
    { id: "3", projectId: null, date: "2026-12-08", startTime: "09:00", endTime: "10:00", hours: 1, title: "C", description: "" },
  ];

  it("a project step covers its project, internal covers no-project time, final covers all", () => {
    expect(entriesInScope(entries, { kind: "PROJECT", projectId: "edu" }).map((e) => e.id)).toEqual(["1"]);
    expect(entriesInScope(entries, { kind: "INTERNAL", projectId: null }).map((e) => e.id)).toEqual(["3"]);
    expect(entriesInScope(entries, { kind: "FINAL", projectId: null })).toHaveLength(3);
  });

  it("the fingerprint changes when an entry changes, not when the order does", () => {
    const base = canonicalEntries(entries);
    expect(canonicalEntries([...entries].reverse())).toBe(base);
    expect(canonicalEntries([{ ...entries[0], endTime: "12:30" }, entries[1], entries[2]])).not.toBe(base);
    expect(canonicalEntries([{ ...entries[0], projectId: "fit" }, entries[1], entries[2]])).not.toBe(base);
  });
});
