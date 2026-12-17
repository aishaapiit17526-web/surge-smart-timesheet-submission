// Server-only. Database-backed reminder scheduling and delivery.
import { prisma } from "@/lib/prisma";
import {
  participantFireTimes,
  type ReminderTarget,
} from "@/lib/calendar/reminders";
import {
  formatShortDate,
  formatShortDateTime,
  formatTimeRange,
} from "@/lib/calendar/time";
import { notify, type Tx } from "./core";
import { stillInScope } from "./scope";

function targetOf(c: {
  allDay: boolean;
  startsAt: Date;
  localDate: Date;
}): ReminderTarget {
  return {
    allDay: c.allDay,
    start: c.startsAt,
    dateKey: c.localDate.toISOString().slice(0, 10),
  };
}

/**
 * Makes the SCHEDULED occurrences of a commitment match its current rules,
 * schedule and participants. Old pending occurrences are cancelled; delivered
 * ones are never touched (history is kept). Call inside the same transaction
 * as the change that requires it.
 */
export async function syncOccurrences(
  tx: Tx,
  commitmentId: string,
  onlyEmployeeIds?: string[],
) {
  const c = await tx.commitment.findUnique({
    where: { id: commitmentId },
    select: {
      status: true,
      allDay: true,
      startsAt: true,
      localDate: true,
      scheduleVersion: true,
      participants: {
        select: { employeeId: true, status: true, removedAt: true },
      },
      reminderRules: {
        select: { scope: true, employeeId: true, offsetMinutes: true },
      },
    },
  });
  if (!c) return;
  const now = new Date();
  const target = targetOf(c);
  const shared = c.reminderRules
    .filter((r) => r.scope === "SHARED")
    .map((r) => r.offsetMinutes);

  const people = c.participants.filter(
    (p) => !onlyEmployeeIds || onlyEmployeeIds.includes(p.employeeId),
  );
  const desired = new Map<string, Set<number>>();
  for (const p of people) {
    const attending =
      c.status === "ACTIVE" && !p.removedAt && p.status !== "DECLINED";
    const own = c.reminderRules
      .filter((r) => r.scope === "INDIVIDUAL" && r.employeeId === p.employeeId)
      .map((r) => r.offsetMinutes);
    const times = attending
      ? participantFireTimes(target, shared, own, now)
      : [];
    desired.set(p.employeeId, new Set(times.map((t) => t.getTime())));
  }

  const existing = await tx.reminderOccurrence.findMany({
    where: {
      commitmentId,
      status: "SCHEDULED",
      employeeId: { in: [...desired.keys()] },
    },
    select: { id: true, employeeId: true, fireAt: true, scheduleVersion: true },
  });

  const keep = new Set<string>();
  const stale: string[] = [];
  for (const o of existing) {
    const wanted = desired.get(o.employeeId);
    const key = `${o.employeeId}|${o.fireAt.getTime()}`;
    if (
      wanted?.has(o.fireAt.getTime()) &&
      o.scheduleVersion === c.scheduleVersion &&
      !keep.has(key)
    ) {
      keep.add(key);
    } else {
      stale.push(o.id);
    }
  }
  if (stale.length) {
    await tx.reminderOccurrence.updateMany({
      where: { id: { in: stale }, status: "SCHEDULED" },
      data: { status: "CANCELLED", cancelledAt: now },
    });
  }

  const create: {
    commitmentId: string;
    employeeId: string;
    fireAt: Date;
    scheduleVersion: number;
  }[] = [];
  for (const [employeeId, times] of desired) {
    for (const t of times) {
      if (!keep.has(`${employeeId}|${t}`)) {
        create.push({
          commitmentId,
          employeeId,
          fireAt: new Date(t),
          scheduleVersion: c.scheduleVersion,
        });
      }
    }
  }
  if (create.length) await tx.reminderOccurrence.createMany({ data: create });
}

/** Cancels every pending reminder of a commitment (cancellation, deletion). */
export async function cancelOccurrences(
  tx: Tx,
  commitmentId: string,
  employeeId?: string,
) {
  await tx.reminderOccurrence.updateMany({
    where: {
      commitmentId,
      status: "SCHEDULED",
      ...(employeeId ? { employeeId } : {}),
    },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });
}

/**
 * Delivers this employee's due reminders. Runs on sign-in/page load and on the
 * 60-second poll. Each occurrence is claimed with a conditional update, so two
 * tabs (or two servers) can never deliver the same reminder twice; the
 * notification dedupe key is a second guard. Eligibility is re-checked first.
 */
export async function deliverDueReminders(
  employeeId: string,
  now = new Date(),
) {
  const due = await prisma.reminderOccurrence.findMany({
    where: { employeeId, status: "SCHEDULED", fireAt: { lte: now } },
    orderBy: { fireAt: "asc" },
    take: 50,
    select: {
      id: true,
      fireAt: true,
      scheduleVersion: true,
      employee: { select: { isActive: true, departmentId: true } },
      commitment: {
        select: {
          id: true,
          title: true,
          status: true,
          allDay: true,
          startsAt: true,
          endsAt: true,
          localDate: true,
          scheduleVersion: true,
          category: true,
          projectId: true,
          departmentId: true,
          createdById: true,
          participants: {
            where: { employeeId },
            select: { status: true, removedAt: true },
          },
        },
      },
    },
  });

  let delivered = 0;
  for (const o of due) {
    const c = o.commitment;
    const p = c.participants[0];
    const valid =
      o.employee.isActive &&
      c.status === "ACTIVE" &&
      o.scheduleVersion === c.scheduleVersion &&
      !!p &&
      !p.removedAt &&
      p.status !== "DECLINED" &&
      c.endsAt.getTime() > now.getTime() &&
      (await stillInScope(employeeId, o.employee.departmentId, c));

    await prisma.$transaction(async (tx) => {
      const claimed = await tx.reminderOccurrence.updateMany({
        where: { id: o.id, status: "SCHEDULED" },
        data: valid
          ? { status: "DELIVERED", deliveredAt: now }
          : { status: "CANCELLED", cancelledAt: now },
      });
      if (!valid || claimed.count !== 1) return;
      const late = now.getTime() - o.fireAt.getTime() > 5 * 60_000;
      const when = c.allDay
        ? `All day, ${formatShortDate(c.startsAt)}`
        : `Starts ${formatShortDateTime(c.startsAt)} (${formatTimeRange(c.startsAt, c.endsAt, false)})`;
      await notify(tx, [employeeId], {
        type: "REMINDER",
        commitmentId: c.id,
        title: `Reminder: ${c.title}`,
        body: late
          ? `${when}. This reminder was delivered late because you were signed out.`
          : `${when}.`,
        dedupeKey: () => `reminder:${o.id}`,
      });
      delivered += 1;
    });
  }
  return delivered;
}
