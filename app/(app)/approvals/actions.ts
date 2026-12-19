"use server";

import { refresh } from "next/cache";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { bulkIneligibility } from "@/server/timesheet-approvals/queries";
import {
  approveSteps,
  requestChanges,
  type DecisionTarget,
} from "@/server/timesheet-approvals/workflow";

/*
 * Server Actions for Time approvals. Anyone can call these directly, so each
 * checks the signed-in person and every value; the workflow then checks
 * authority, self-approval, state and versions again inside a transaction.
 */

export type DecisionResult =
  | { ok: true; finalized?: boolean }
  | { ok: false; error: string };

const INVALID = { ok: false as const, error: "This request isn't valid. Reload the page and try again." };

function isTarget(value: unknown): value is DecisionTarget {
  const target = value as DecisionTarget;
  return (
    typeof target === "object" &&
    target !== null &&
    typeof target.timesheetId === "string" &&
    Number.isInteger(target.submissionVersion) &&
    Array.isArray(target.steps) &&
    target.steps.length > 0 &&
    target.steps.length <= 20 &&
    target.steps.every(
      (step) => typeof step?.id === "string" && Number.isInteger(step.version),
    )
  );
}

export async function approveReview(
  target: DecisionTarget,
  comment: string,
): Promise<DecisionResult> {
  const actor = await requireEmployee();
  if (!isTarget(target) || typeof comment !== "string" || comment.length > 2000) {
    return INVALID;
  }
  const result = await approveSteps(prisma, actor, target, comment);
  if (!result.ok) return result;
  refresh();
  return { ok: true, finalized: result.finalized };
}

export async function requestReviewChanges(
  target: DecisionTarget,
  reason: string,
  entryIds: string[],
): Promise<DecisionResult> {
  const actor = await requireEmployee();
  if (
    !isTarget(target) ||
    typeof reason !== "string" ||
    !Array.isArray(entryIds) ||
    entryIds.length > 200 ||
    entryIds.some((id) => typeof id !== "string")
  ) {
    return INVALID;
  }
  const result = await requestChanges(prisma, actor, target, reason, entryIds);
  if (!result.ok) return result;
  refresh();
  return { ok: true };
}

export interface BulkOutcome {
  timesheetId: string;
  ok: boolean;
  error?: string;
}

/** Approves each eligible submission in its own transaction; reports each */
export async function bulkApprove(
  targets: DecisionTarget[],
): Promise<{ ok: true; outcomes: BulkOutcome[] } | { ok: false; error: string }> {
  const actor = await requireEmployee();
  if (!Array.isArray(targets) || targets.length === 0 || targets.length > 100) {
    return INVALID;
  }
  const outcomes: BulkOutcome[] = [];
  for (const target of targets) {
    if (!isTarget(target)) {
      outcomes.push({ timesheetId: "", ok: false, error: "Invalid" });
      continue;
    }
    const reason = await bulkIneligibility(actor, target);
    if (reason) {
      outcomes.push({ timesheetId: target.timesheetId, ok: false, error: reason });
      continue;
    }
    const result = await approveSteps(prisma, actor, target, "");
    outcomes.push(
      result.ok
        ? { timesheetId: target.timesheetId, ok: true }
        : { timesheetId: target.timesheetId, ok: false, error: result.error },
    );
  }
  refresh();
  return { ok: true, outcomes };
}
