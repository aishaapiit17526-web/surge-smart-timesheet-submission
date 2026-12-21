// Server-only. Approved 17 Dec 2026 (option B).
//
// Keeps Calendar participation in step with project membership and employee
// status. Callers pass their own transaction, so the membership change and
// this clean-up commit or roll back together:
//   - removeProjectMember (server/projects.ts) calls onProjectMembershipEnded,
//   - a change of project manager calls onProjectManagerChanged for the
//     previous PM (the app has no screen for that yet; use it when one exists),
//   - deactivating an employee (server/employees.ts) calls onEmployeeDeactivated.
//
// For the person concerned, on commitments that have not ended yet
// (endsAt > now, the Calendar's definition of upcoming), it:
//   - marks their participation removed (time released, access gone),
//   - cancels their own scheduled reminders for it,
//   - sends one "removed" notification per commitment,
//   - writes one audit entry per commitment.
// Past commitments and history are untouched. Commitments the person
// organised are left alone (the organiser keeps their own booking), and other
// participants' rows and reminders are never changed. Running it again finds
// nothing left to remove, so it adds no duplicate notifications or audit
// entries. The read-time membership checks stay in place as a safety net.
import { prisma } from "@/lib/prisma";
import {
  audit,
  lockEmployees,
  notify,
  TX_OPTIONS,
  type Tx,
} from "@/server/calendar/core";
import { cancelOccurrences } from "@/server/calendar/reminders";
import { formatShortDateTime } from "@/lib/calendar/time";

/**
 * Pass the Project module's own transaction as `tx` so the removal and this
 * clean-up commit or roll back together. Without `tx` it runs in its own
 * transaction; it is idempotent, so a failed run can simply be retried, and
 * the read-time checks already block access in the meantime.
 */
export async function onProjectMembershipEnded(
  input: {
    projectId: string;
    employeeId: string;
    /** Who made the change in the Project module (for the audit entry). */
    actorId: string;
    now?: Date;
  },
  tx?: Tx,
) {
  return tx
    ? endMembership(tx, input)
    : prisma.$transaction((t) => endMembership(t, input), TX_OPTIONS);
}

async function endMembership(
  tx: Tx,
  input: { projectId: string; employeeId: string; actorId: string; now?: Date },
) {
  const { projectId, employeeId, actorId } = input;
  const now = input.now ?? new Date();
  {
    // Still a member or still the PM (e.g. re-added in the same request): nothing to do.
    const [assignment, project] = await Promise.all([
      tx.projectAssignment.findFirst({
        where: { projectId, employeeId },
        select: { id: true },
      }),
      tx.project.findUnique({
        where: { id: projectId },
        select: { managerId: true },
      }),
    ]);
    if (assignment || project?.managerId === employeeId)
      return { removedFrom: 0 };

    await lockEmployees(tx, [employeeId]);
    const rows = await tx.commitmentParticipant.findMany({
      where: {
        employeeId,
        removedAt: null,
        commitment: {
          projectId,
          category: "PROJECT",
          status: "ACTIVE",
          endsAt: { gt: now },
          createdById: { not: employeeId },
        },
      },
      select: {
        id: true,
        commitment: { select: { id: true, title: true, startsAt: true } },
      },
    });

    for (const row of rows) {
      const c = row.commitment;
      await tx.commitmentParticipant.update({
        where: { id: row.id },
        data: { removedAt: now, removedById: actorId },
      });
      await cancelOccurrences(tx, c.id, employeeId);
      await notify(tx, [employeeId], {
        type: "REMOVED",
        commitmentId: null, // the employee no longer has access, so no link
        title: `Removed from ${c.title}`,
        body: `You are no longer on this project, so ${c.title} (${formatShortDateTime(c.startsAt)}) was removed from your calendar.`,
        dedupeKey: () => `removed:${c.id}:${employeeId}:${now.getTime()}`,
      });
      await audit(
        tx,
        actorId,
        "PARTICIPANT_REMOVED_PROJECT_MEMBERSHIP_ENDED",
        c.id,
        { employeeId, projectId },
      );
    }
    return { removedFrom: rows.length };
  }
}

/**
 * A project's manager changed. The previous PM loses this project's upcoming
 * commitments only if they are no longer on the project at all (still a team
 * member, or PM again, means nothing changes).
 */
export async function onProjectManagerChanged(
  input: {
    projectId: string;
    previousManagerId: string;
    actorId: string;
    now?: Date;
  },
  tx?: Tx,
) {
  return onProjectMembershipEnded(
    {
      projectId: input.projectId,
      employeeId: input.previousManagerId,
      actorId: input.actorId,
      now: input.now,
    },
    tx,
  );
}

/**
 * HR deactivated an employee: take them off every upcoming commitment they
 * were invited to (company, department and project; personal commitments are
 * always their own, so they stay). Pass the deactivation's transaction as `tx`.
 */
export async function onEmployeeDeactivated(
  input: { employeeId: string; actorId: string; now?: Date },
  tx?: Tx,
) {
  return tx
    ? endParticipation(tx, input)
    : prisma.$transaction((t) => endParticipation(t, input), TX_OPTIONS);
}

async function endParticipation(
  tx: Tx,
  input: { employeeId: string; actorId: string; now?: Date },
) {
  const { employeeId, actorId } = input;
  const now = input.now ?? new Date();
  const employee = await tx.employeeProfile.findUnique({
    where: { id: employeeId },
    select: { isActive: true },
  });
  // Reactivated in the meantime (or gone): nothing to do.
  if (!employee || employee.isActive) return { removedFrom: 0 };

  await lockEmployees(tx, [employeeId]);
  const rows = await tx.commitmentParticipant.findMany({
    where: {
      employeeId,
      removedAt: null,
      isOrganiser: false,
      commitment: {
        status: "ACTIVE",
        endsAt: { gt: now },
        createdById: { not: employeeId },
      },
    },
    select: {
      id: true,
      addedAt: true,
      commitment: { select: { id: true, title: true, startsAt: true } },
    },
  });

  for (const row of rows) {
    const c = row.commitment;
    await tx.commitmentParticipant.update({
      where: { id: row.id },
      data: { removedAt: now, removedById: actorId },
    });
    await cancelOccurrences(tx, c.id, employeeId);
    await notify(tx, [employeeId], {
      type: "REMOVED",
      commitmentId: null, // an inactive employee has no access, so no link
      title: `Removed from ${c.title}`,
      body: `Your account was deactivated, so ${c.title} (${formatShortDateTime(c.startsAt)}) was removed from your calendar.`,
      // One per participation: a repeat call cannot add a second one.
      dedupeKey: () => `deactivated:${row.id}:${row.addedAt.getTime()}`,
    });
    await audit(tx, actorId, "PARTICIPANT_REMOVED_EMPLOYEE_DEACTIVATED", c.id, {
      employeeId,
    });
  }
  return { removedFrom: rows.length };
}
