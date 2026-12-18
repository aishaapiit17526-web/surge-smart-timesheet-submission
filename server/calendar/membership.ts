// Server-only. Approved 17 Dec 2026 (option B).
//
// The Project module calls this right after it removes a ProjectAssignment,
// or after it changes a project's manager (call it for the previous PM).
// That one call is the only change outside the Calendar module, and it is
// not wired in yet: it needs the main-branch Project module file.
//
// For the employee who left, on that project's commitments that have not
// ended yet, it:
//   - marks their participation removed (time released, access gone),
//   - cancels their scheduled reminders,
//   - sends one "removed" notification per commitment,
//   - writes one audit entry per commitment.
// Past commitments and history are untouched. Commitments the employee
// created are left alone (the organiser keeps their own booking). The
// read-time membership checks stay in place as a safety net.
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
