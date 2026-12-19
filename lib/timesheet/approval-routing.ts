import {
  APPROVAL_RULES,
  type ApprovalRules,
  type ReviewKind,
  type ReviewerRole,
} from "./approval-rules";

/*
 * Who reviews a submitted week. Pure: the server loads the facts
 * (server/timesheet-approvals/routing-input.ts) and stores the result.
 *
 * The PDF's 11 rows come down to these rules:
 * 1. Each project's hours go to that project's PM. Internal (non-project)
 *    hours go to the employee's home Department Head.
 * 2. Nobody approves their own hours: a PM's hours on their own project go
 *    to their home Department Head, and a Department Head's week goes to the
 *    designated senior reviewer (rules 9 and 11).
 * 3. The home Department Head then reviews the whole week, unless the week
 *    is one project only (rule 1: the PM's decision is final).
 * 4. When the same person would review every step, one decision covers them
 *    all (no separate final step).
 * A reviewer who is missing or deactivated is never skipped: the step keeps
 * an `issue` that says what has to be fixed.
 */

export interface RoutingPerson {
  id: string;
  name: string;
  isActive: boolean;
}

export interface RoutingInput {
  submitter: { id: string; name: string };
  /** The submitter's home department */
  department: { id: string; name: string; head: RoutingPerson | null };
  /** Configured reviewer of this department head's own week, or null */
  seniorReviewer: RoutingPerson | null;
  /** Projects with hours in the week */
  projects: {
    id: string;
    name: string;
    manager: RoutingPerson;
  }[];
  /** True when some hours have no project */
  hasInternalHours: boolean;
  /** Recorded hours per date ("YYYY-MM-DD"), all work */
  dailyHours: Record<string, number>;
  /** Active HR employees, for an HR exception review */
  hrReviewerIds: string[];
}

export interface PlannedStep {
  scopeKey: string;
  kind: ReviewKind;
  projectId: string | null;
  /** Null for the HR pool, or when nobody can review it (see `issue`) */
  reviewerId: string | null;
  reviewerName: string | null;
  reviewerRole: ReviewerRole;
  /** Why this reviewer, when it isn't the obvious one */
  note: string | null;
  /** What blocks this step, e.g. no Department Head */
  issue: string | null;
}

interface Resolved {
  id: string | null;
  name: string | null;
  role: ReviewerRole;
  issue: string | null;
}

export const FINAL_SCOPE = "final";
export const INTERNAL_SCOPE = "internal";
export const HR_SCOPE = "hr";
export const projectScope = (projectId: string) => `project:${projectId}`;

function blocked(role: ReviewerRole, issue: string): Resolved {
  return { id: null, name: null, role, issue };
}

function seniorReviewer(input: RoutingInput): Resolved {
  const senior = input.seniorReviewer;
  const department = input.department.name;
  if (!senior) {
    return blocked(
      "SENIOR_REVIEWER",
      `No senior reviewer is set up for the Head of ${department}. Ask your IT Admin to set one.`,
    );
  }
  if (senior.id === input.submitter.id) {
    return blocked(
      "SENIOR_REVIEWER",
      `The senior reviewer for the Head of ${department} can't be the Department Head. Ask your IT Admin to change it.`,
    );
  }
  if (!senior.isActive) {
    return blocked(
      "SENIOR_REVIEWER",
      `The senior reviewer for the Head of ${department} (${senior.name}) is deactivated. Ask your IT Admin to set a new one.`,
    );
  }
  return {
    id: senior.id,
    name: senior.name,
    role: "SENIOR_REVIEWER",
    issue: null,
  };
}

function homeHead(input: RoutingInput): Resolved {
  const { head, name } = input.department;
  if (!head) {
    return blocked(
      "DEPARTMENT_HEAD",
      `${name} has no Department Head, so nobody can review these hours. Ask HR to set one.`,
    );
  }
  if (head.id === input.submitter.id) return seniorReviewer(input);
  if (!head.isActive) {
    return blocked(
      "DEPARTMENT_HEAD",
      `The Head of ${name} (${head.name}) is deactivated. Ask HR to set a new Department Head.`,
    );
  }
  return { id: head.id, name: head.name, role: "DEPARTMENT_HEAD", issue: null };
}

function toStep(
  scopeKey: string,
  kind: ReviewKind,
  projectId: string | null,
  reviewer: Resolved,
  note: string | null,
): PlannedStep {
  return {
    scopeKey,
    kind,
    projectId,
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reviewerRole: reviewer.role,
    note,
    issue: reviewer.issue,
  };
}

/** Whether a policy rule sends this week to HR, and why */
export function hrReviewReason(
  dailyHours: Record<string, number>,
  rules: ApprovalRules = APPROVAL_RULES,
): string | null {
  if (rules.hrReview === "EVERY_TIMESHEET") {
    return "HR reviews every timesheet";
  }
  const limit = rules.hrExceptionDailyHours;
  if (limit !== null && Object.values(dailyHours).some((h) => h > limit)) {
    return `A day has more than ${limit} hours`;
  }
  return null;
}

/** The review steps a submitted week needs, in display order. */
export function planApprovalRoute(
  input: RoutingInput,
  rules: ApprovalRules = APPROVAL_RULES,
): PlannedStep[] {
  const me = input.submitter.id;
  const steps: PlannedStep[] = [];

  if (input.department.head?.id === me) {
    // Rules 9 and 11: a Department Head's whole week, one decision
    steps.push(
      toStep(
        FINAL_SCOPE,
        "FINAL",
        null,
        seniorReviewer(input),
        "Department Heads are reviewed by a designated senior reviewer",
      ),
    );
  } else {
    const projects = [...input.projects].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const project of projects) {
      const { manager } = project;
      if (manager.id === me) {
        // Rules 6, 7 and 8: nobody approves their own project hours
        const head = homeHead(input);
        steps.push(
          toStep(
            projectScope(project.id),
            "PROJECT",
            project.id,
            head,
            `You manage ${project.name}, so these hours go to your ${head.role === "SENIOR_REVIEWER" ? "senior reviewer" : "Department Head"}`,
          ),
        );
      } else if (!manager.isActive) {
        steps.push(
          toStep(
            projectScope(project.id),
            "PROJECT",
            project.id,
            blocked(
              "PROJECT_MANAGER",
              `The project manager of ${project.name} (${manager.name}) is deactivated. Ask your Department Head to assign a new one.`,
            ),
            null,
          ),
        );
      } else {
        steps.push(
          toStep(
            projectScope(project.id),
            "PROJECT",
            project.id,
            {
              id: manager.id,
              name: manager.name,
              role: "PROJECT_MANAGER",
              issue: null,
            },
            null,
          ),
        );
      }
    }

    // Rule 5: internal or non-project work
    if (input.hasInternalHours) {
      steps.push(
        toStep(INTERNAL_SCOPE, "INTERNAL", null, homeHead(input), null),
      );
    }

    // Rule 1: one project and nothing else -> the PM's decision is final.
    // Otherwise the home Department Head reviews the whole week (rules 2-4),
    // unless they already review every step (rules 5-7: one decision).
    const singleProject = steps.length === 1 && steps[0].kind === "PROJECT";
    if (steps.length > 0 && !singleProject) {
      const head = homeHead(input);
      // (Also true when every step has the same missing-head issue: one
      // issue to fix, not two)
      const headReviewsAll = steps.every(
        (step) => step.reviewerId === head.id && step.issue === head.issue,
      );
      if (!headReviewsAll) {
        steps.push(
          toStep(
            FINAL_SCOPE,
            "FINAL",
            null,
            head,
            "Consolidated review of the whole week",
          ),
        );
      }
    }
  }

  const hrReason = hrReviewReason(input.dailyHours, rules);
  if (hrReason) {
    const others = input.hrReviewerIds.filter((id) => id !== me);
    steps.push({
      scopeKey: HR_SCOPE,
      kind: "EXCEPTION",
      projectId: null,
      reviewerId: null,
      reviewerName: null,
      reviewerRole: "HR",
      note: hrReason,
      issue:
        others.length > 0
          ? null
          : "There is no other active HR employee to review this policy exception.",
    });
  }

  return steps;
}
