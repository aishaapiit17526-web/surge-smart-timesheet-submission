// Server-only. Commitment mutations: every path re-checks authority,
// eligibility and strict conflicts inside one locked transaction.
import { loadLoggableProjects } from "@/lib/timesheet/load";
import { prisma } from "@/lib/prisma";
import {
  canCreate,
  canManage,
  denialMessage,
  type CommitmentFacts,
} from "@/lib/calendar/permissions";
import {
  CONFLICT_ERROR_CODE,
  commitmentBlocksTime,
  overrideAuditDetails,
  parseAllowConflicts,
} from "@/lib/calendar/conflicts";
import {
  checkReminder,
  describeOffset,
  type ReminderTarget,
} from "@/lib/calendar/reminders";
import {
  colomboDateKey as todayKey,
  formatShortDate,
  formatShortDateTime,
  formatTimeRange,
} from "@/lib/calendar/time";
import {
  toSchedule,
  validateCommitment,
  validateOffsets,
  type FieldErrors,
  type Schedule,
} from "@/lib/calendar/validation";
import {
  CalendarError,
  TX_OPTIONS,
  audit,
  lockEmployees,
  notFound,
  notify,
  type Actor,
  type ConflictView,
  type Tx,
} from "./core";
import { eligiblePeople, organiserEligible } from "./scope";
import { cancelOccurrences, syncOccurrences } from "./reminders";

const invalid = (errors: FieldErrors) =>
  new CalendarError(422, "invalid", "Please correct the highlighted fields.", {
    fieldErrors: errors,
  });

const whenText = (s: { startsAt: Date; endsAt: Date; allDay: boolean }) =>
  s.allDay
    ? `${formatShortDate(s.startsAt)}, all day`
    : `${formatShortDateTime(s.startsAt)} – ${formatTimeRange(s.startsAt, s.endsAt, false).split(" – ")[1]}`;

/**
 * New bookings and reschedules may not start in the past. All-day
 * commitments are allowed for the current Colombo date.
 */
function assertNotPast(s: Schedule, now = new Date()) {
  if (s.allDay) {
    if (s.localDate < todayKey(now))
      throw invalid({ date: "Choose today or a later date." });
  } else if (s.startsAt.getTime() < now.getTime()) {
    throw invalid({
      startTime: "This start time has already passed. Choose a later time.",
    });
  }
}

/** Personal work can only be for a project the person can log time to */
async function assertLoggable(actor: Actor, projectId: string | null) {
  if (!projectId) return;
  const projects = await loadLoggableProjects(actor.employeeId);
  if (!projects.some((p) => p.id === projectId))
    throw invalid({ workProjectId: "Choose one of your own projects." });
}

/** Creator and project PM, only while they still hold authority over this commitment. */
async function currentManagers(
  tx: Tx,
  c: {
    category: string;
    createdById: string;
    departmentId: string | null;
    project: {
      managerId: string;
      departmentId: string;
      isActive: boolean;
    } | null;
  },
) {
  const ids = new Set<string>();
  if (c.project?.isActive) {
    const pm = await tx.employeeProfile.findUnique({
      where: { id: c.project.managerId },
      select: { isActive: true },
    });
    if (pm?.isActive) ids.add(c.project.managerId);
  }
  const creator = await tx.employeeProfile.findUnique({
    where: { id: c.createdById },
    select: { isActive: true, headOf: { select: { id: true } } },
  });
  if (creator?.isActive) {
    let ok = false;
    if (c.category === "COMPANY") {
      ok = !!(await tx.calendarCompanyGrant.findFirst({
        where: { employeeId: c.createdById, revokedAt: null },
        select: { id: true },
      }));
    } else if (c.category === "DEPARTMENT") {
      ok = !!c.departmentId && creator.headOf?.id === c.departmentId;
    } else if (c.category === "PROJECT" && c.project?.isActive) {
      ok =
        c.project.managerId === c.createdById ||
        creator.headOf?.id === c.project.departmentId;
    }
    if (ok) ids.add(c.createdById);
  }
  return ids;
}

/**
 * Conflicts across ALL categories (the on-screen filter never applies).
 * Pending/accepted rows on active, time-blocking commitments reserve time;
 * adjacent ranges are fine; the commitment being edited is left out. Titles
 * only for commitments the actor takes part in, otherwise "Busy". Must run
 * after lockEmployees().
 */
async function findConflictViews(
  tx: Tx,
  actor: Actor,
  employeeIds: string[],
  s: Pick<Schedule, "startsAt" | "endsAt" | "allDay" | "reservesWholeDay">,
  excludeCommitmentId?: string,
): Promise<ConflictView[]> {
  if (
    !commitmentBlocksTime(s.allDay, s.reservesWholeDay) ||
    employeeIds.length === 0
  )
    return [];
  const clashes = await tx.commitmentParticipant.findMany({
    where: {
      employeeId: { in: employeeIds },
      removedAt: null,
      status: { not: "DECLINED" },
      commitment: {
        status: "ACTIVE",
        id: excludeCommitmentId ? { not: excludeCommitmentId } : undefined,
        startsAt: { lt: s.endsAt },
        endsAt: { gt: s.startsAt },
        OR: [{ allDay: false }, { reservesWholeDay: true }],
      },
    },
    select: {
      employeeId: true,
      employee: { select: { fullName: true, departmentId: true } },
      // Only ids/times here; a title is fetched separately and only if visible.
      commitment: {
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          createdById: true,
          category: true,
          projectId: true,
          departmentId: true,
        },
      },
    },
  });
  if (!clashes.length) return [];

  // People removed from a project (or moved out of a department) no longer hold
  // FUTURE time for its commitments, even though their history row remains.
  const projectIds = [
    ...new Set(
      clashes.flatMap((c) =>
        c.commitment.category === "PROJECT" && c.commitment.projectId
          ? [c.commitment.projectId]
          : [],
      ),
    ),
  ];
  const members = new Set<string>();
  if (projectIds.length) {
    const projects = await tx.project.findMany({
      where: { id: { in: projectIds }, isActive: true },
      select: {
        id: true,
        managerId: true,
        assignments: {
          where: { employeeId: { in: employeeIds } },
          select: { employeeId: true },
        },
      },
    });
    for (const pr of projects) {
      members.add(`${pr.id}|${pr.managerId}`);
      for (const a of pr.assignments) members.add(`${pr.id}|${a.employeeId}`);
    }
  }
  const now = Date.now();
  const holding = clashes.filter(({ commitment: c, employeeId, employee }) => {
    if (c.endsAt.getTime() <= now || c.createdById === employeeId) return true;
    if (c.category === "PROJECT")
      return members.has(`${c.projectId}|${employeeId}`);
    if (c.category === "DEPARTMENT")
      return c.departmentId === employee.departmentId;
    return true;
  });
  if (!holding.length) return [];

  const visibleIds = new Set(
    (
      await tx.commitmentParticipant.findMany({
        where: {
          employeeId: actor.employeeId,
          removedAt: null,
          commitmentId: { in: holding.map((c) => c.commitment.id) },
        },
        select: { commitmentId: true },
      })
    ).map((r) => r.commitmentId),
  );
  const titles = new Map(
    (
      await tx.commitment.findMany({
        where: { id: { in: [...visibleIds] } },
        select: { id: true, title: true },
      })
    ).map((c) => [c.id, c.title]),
  );
  return holding.map((c) => ({
    employeeId: c.employeeId,
    employeeName:
      c.employeeId === actor.employeeId ? "You" : c.employee.fullName,
    start: c.commitment.startsAt.toISOString(),
    end: c.commitment.endsAt.toISOString(),
    label: titles.get(c.commitment.id) ?? "Busy",
  }));
}

/** Strict: re-accepting and adding participants never book over a clash. */
async function assertNoConflicts(
  tx: Tx,
  actor: Actor,
  employeeIds: string[],
  s: Pick<Schedule, "startsAt" | "endsAt" | "allDay" | "reservesWholeDay">,
  excludeCommitmentId?: string,
) {
  const conflicts = await findConflictViews(
    tx,
    actor,
    employeeIds,
    s,
    excludeCommitmentId,
  );
  if (!conflicts.length) return;
  throw new CalendarError(
    409,
    CONFLICT_ERROR_CODE,
    "This time overlaps an existing commitment. Change the time or the participants, then save again.",
    { conflicts, canOverride: false },
  );
}

/**
 * Create and reschedule: a clash is a warning. Without an override it stops
 * with 409 so the organiser can change the time or book anyway. With
 * `allowConflicts: true` the clashes are recalculated here and returned so
 * the override can be audited; callers have already checked that the actor
 * may create or manage this commitment, so only an authorised organiser or
 * manager ever gets this far.
 */
async function checkConflicts(
  tx: Tx,
  actor: Actor,
  employeeIds: string[],
  s: Pick<Schedule, "startsAt" | "endsAt" | "allDay" | "reservesWholeDay">,
  allowConflicts: boolean,
  excludeCommitmentId?: string,
): Promise<ConflictView[]> {
  const conflicts = await findConflictViews(
    tx,
    actor,
    employeeIds,
    s,
    excludeCommitmentId,
  );
  if (conflicts.length && !allowConflicts) {
    throw new CalendarError(
      409,
      CONFLICT_ERROR_CODE,
      conflicts.length === 1
        ? "Someone is busy at this time. Change the time, or book anyway."
        : "Some people are busy at this time. Change the time, or book anyway.",
      { conflicts, canOverride: true },
    );
  }
  return conflicts;
}

function allowConflictsFrom(body: unknown): boolean {
  const parsed = parseAllowConflicts(
    (body as { allowConflicts?: unknown } | null)?.allowConflicts,
  );
  if (!parsed.ok)
    throw invalid({
      allowConflicts: "Send allowConflicts as true or false.",
    });
  return parsed.value;
}

/** How long an identical repeat submission is treated as the same booking. */
const REPEAT_WINDOW_MS = 2 * 60_000;

async function loadFacts(tx: Tx, id: string) {
  const c = await tx.commitment.findUnique({
    where: { id },
    include: {
      project: {
        select: {
          id: true,
          name: true,
          departmentId: true,
          managerId: true,
          isActive: true,
        },
      },
      participants: {
        include: {
          employee: {
            select: { departmentId: true, fullName: true, isActive: true },
          },
        },
      },
    },
  });
  if (!c) throw notFound();
  const facts: CommitmentFacts = {
    category: c.category,
    projectId: c.projectId,
    departmentId: c.departmentId,
    createdById: c.createdById,
    participants: c.participants
      .filter((p) => !p.removedAt)
      .map((p) => ({
        employeeId: p.employeeId,
        departmentId: p.employee.departmentId,
      })),
    project: c.project,
  };
  return { c, facts };
}

async function requireManage(tx: Tx, actor: Actor, id: string) {
  const loaded = await loadFacts(tx, id);
  const isParticipant = loaded.facts.participants.some(
    (p) => p.employeeId === actor.employeeId,
  );
  const decision = canManage(actor, loaded.facts);
  if (!decision.allowed) {
    // Personal commitments of other people are invisible: do not confirm they exist.
    if (loaded.c.category === "PERSONAL" && !isParticipant) throw notFound();
    throw new CalendarError(
      403,
      decision.reason,
      denialMessage(decision.reason),
    );
  }
  if (loaded.c.status === "CANCELLED")
    throw new CalendarError(
      409,
      "cancelled",
      "This commitment has been cancelled.",
    );
  return loaded;
}

/* ───────────────────────────── create ───────────────────────────── */

export async function createCommitment(actor: Actor, body: unknown) {
  const allowConflicts = allowConflictsFrom(body);
  const parsed = validateCommitment(body);
  if (!parsed.ok) throw invalid(parsed.errors);
  const input = parsed.value;
  const scopeId = input.projectId ?? input.departmentId;

  const decision = canCreate(actor, input.category, scopeId);
  if (!decision.allowed)
    throw new CalendarError(
      403,
      decision.reason,
      denialMessage(decision.reason),
    );

  const schedule = toSchedule(
    input.date,
    input.allDay,
    input.reservesWholeDay,
    input.startTime,
    input.endTime,
  );
  if (!schedule.ok) throw invalid(schedule.errors);
  const s = schedule.value;
  assertNotPast(s);
  await assertLoggable(actor, input.workProjectId);

  // Reminder checks: no past or duplicate reminders.
  const target: ReminderTarget = {
    allDay: s.allDay,
    start: s.startsAt,
    dateKey: s.localDate,
  };
  for (const [i, offset] of input.reminderOffsets.entries()) {
    const problem = checkReminder(
      offset,
      input.reminderOffsets.slice(0, i),
      target,
      new Date(),
    );
    if (problem === "in_past")
      throw invalid({
        reminders: `${describeOffset(offset)} has already passed.`,
      });
  }

  // Participants (organisational only), verified against current records.
  const attendees: { employeeId: string; organiser: boolean }[] = [];
  if (input.category === "PERSONAL") {
    attendees.push({ employeeId: actor.employeeId, organiser: true });
  } else {
    const eligible = await eligiblePeople(actor, input.category, scopeId);
    const eligibleIds = new Set(eligible.map((p) => p.id));
    const chosen = input.wholeGroup ? [...eligibleIds] : input.participantIds;
    const notEligible = chosen.filter((id) => !eligibleIds.has(id));
    if (notEligible.length) {
      throw new CalendarError(
        403,
        "not_eligible",
        "Some selected people cannot be assigned from this scope.",
      );
    }
    const selfOk = organiserEligible(actor, input.category, scopeId, eligible);
    if (input.includeMyself && selfOk)
      attendees.push({ employeeId: actor.employeeId, organiser: true });
    for (const id of chosen)
      if (id !== actor.employeeId)
        attendees.push({ employeeId: id, organiser: false });
    // With "Include Myself" off the organiser coordinates without attending.
    if (!attendees.length) {
      throw invalid({ participantIds: "Choose at least one participant." });
    }
  }

  return prisma.$transaction(async (tx) => {
    const ids = attendees.map((a) => a.employeeId);
    // One booking at a time per organiser, so a double-clicked or resent
    // request sees the first one (below) instead of creating it twice.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar-create:" + actor.employeeId}))`;
    await lockEmployees(tx, ids);

    const repeat = await tx.commitment.findFirst({
      where: {
        createdById: actor.employeeId,
        status: "ACTIVE",
        category: input.category,
        kind: input.kind,
        projectId: input.projectId,
        departmentId: input.departmentId,
        title: input.title,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        allDay: s.allDay,
        createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
      },
      select: {
        id: true,
        participants: {
          where: { removedAt: null },
          select: { employeeId: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    if (
      repeat &&
      repeat.participants
        .map((p) => p.employeeId)
        .sort()
        .join() === [...ids].sort().join()
    )
      return { id: repeat.id, repeated: true };

    const overridden = await checkConflicts(tx, actor, ids, s, allowConflicts);

    const created = await tx.commitment.create({
      data: {
        category: input.category,
        kind: input.kind,
        countsAsWork: input.countsAsWork,
        workCategory: input.workCategory,
        workProjectId: input.workProjectId,
        title: input.title,
        description: input.description,
        location: input.location,
        meetingUrl: input.meetingUrl,
        allDay: s.allDay,
        reservesWholeDay: s.reservesWholeDay,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        localDate: new Date(`${s.localDate}T00:00:00.000Z`),
        projectId: input.projectId,
        departmentId: input.departmentId,
        createdById: actor.employeeId,
        participants: {
          create: attendees.map((a) => ({
            employeeId: a.employeeId,
            isOrganiser: a.organiser,
            status: a.organiser ? "ACCEPTED" : "PENDING",
            respondedAt: a.organiser ? new Date() : null,
            addedById: actor.employeeId,
          })),
        },
        reminderRules: {
          create: input.reminderOffsets.map((offsetMinutes) => ({
            offsetMinutes,
            scope: input.category === "PERSONAL" ? "INDIVIDUAL" : "SHARED",
            employeeId: input.category === "PERSONAL" ? actor.employeeId : null,
            createdById: actor.employeeId,
          })),
        },
      },
      select: {
        id: true,
        title: true,
        startsAt: true,
        endsAt: true,
        allDay: true,
      },
    });

    await syncOccurrences(tx, created.id);

    if (input.category !== "PERSONAL") {
      const others = attendees
        .filter((a) => !a.organiser)
        .map((a) => a.employeeId);
      await notify(tx, others, {
        type: "ASSIGNED",
        commitmentId: created.id,
        title: `New commitment: ${created.title}`,
        body: `${actor.fullName} added you to ${created.title} on ${whenText(created)}. Please accept or decline.`,
      });
      await audit(tx, actor.employeeId, "COMMITMENT_CREATED", created.id, {
        category: input.category,
        kind: input.kind,
        scopeId,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        allDay: s.allDay,
        reservesWholeDay: s.reservesWholeDay,
        participantIds: ids,
        wholeGroup: input.wholeGroup,
      });
      if (overridden.length)
        await audit(tx, actor.employeeId, "CONFLICT_OVERRIDDEN", created.id, {
          on: "create",
          ...overrideAuditDetails(overridden),
        });
    }
    return { id: created.id };
  }, TX_OPTIONS);
}

/* ───────────────────────────── update ───────────────────────────── */

const EDITABLE = [
  "kind",
  "countsAsWork",
  "workCategory",
  "workProjectId",
  "title",
  "description",
  "location",
  "meetingUrl",
] as const;

export async function updateCommitment(
  actor: Actor,
  id: string,
  body: unknown,
) {
  const allowConflicts = allowConflictsFrom(body);
  return prisma.$transaction(async (tx) => {
    const { c } = await requireManage(tx, actor, id);
    // Category and scope cannot change on edit; reuse stored values for validation.
    // The kind and "counts as work" stay as stored unless the request
    // explicitly sends a new one.
    const sent = (body ?? {}) as Record<string, unknown>;
    const parsed = validateCommitment({
      ...sent,
      kind: sent.kind == null ? c.kind : sent.kind,
      countsAsWork: sent.countsAsWork == null ? c.countsAsWork : sent.countsAsWork,
      workCategory:
        sent.workCategory !== undefined
          ? sent.workCategory
          : sent.kind == null || sent.kind === c.kind
            ? c.workCategory
            : null,
      workProjectId: sent.workProjectId === undefined ? c.workProjectId : sent.workProjectId,
      category: c.category,
      projectId: c.projectId,
      departmentId: c.departmentId,
      wholeGroup: true,
    });
    if (!parsed.ok) throw invalid(parsed.errors);
    const input = parsed.value;
    // A project they have left since can stay on it; its hours go to Internal
    if (input.workProjectId !== c.workProjectId)
      await assertLoggable(actor, input.workProjectId);
    const schedule = toSchedule(
      input.date,
      input.allDay,
      input.reservesWholeDay,
      input.startTime,
      input.endTime,
    );
    if (!schedule.ok) throw invalid(schedule.errors);
    const s = schedule.value;

    const scheduleChanged =
      s.startsAt.getTime() !== c.startsAt.getTime() ||
      s.endsAt.getTime() !== c.endsAt.getTime() ||
      s.allDay !== c.allDay ||
      s.reservesWholeDay !== c.reservesWholeDay;
    const changedFields: string[] = EDITABLE.filter(
      (f) => (input[f] ?? null) !== (c[f] ?? null),
    );
    if (scheduleChanged) changedFields.push("schedule");
    if (!changedFields.length) return { id, changed: [] };

    const active = c.participants.filter((p) => !p.removedAt);
    const holding = active
      .filter((p) => p.status !== "DECLINED")
      .map((p) => p.employeeId);
    let overridden: ConflictView[] = [];
    if (scheduleChanged) {
      // The owner may correct when their own work really was
      if (c.category !== "PERSONAL") assertNotPast(s);
      await lockEmployees(tx, holding);
      overridden = await checkConflicts(
        tx,
        actor,
        holding,
        s,
        allowConflicts,
        id,
      );
    }

    await tx.commitment.update({
      where: { id },
      data: {
        kind: input.kind,
        countsAsWork: input.countsAsWork,
        workCategory: input.workCategory,
        workProjectId: input.workProjectId,
        title: input.title,
        description: input.description,
        location: input.location,
        meetingUrl: input.meetingUrl,
        ...(scheduleChanged
          ? {
              allDay: s.allDay,
              reservesWholeDay: s.reservesWholeDay,
              startsAt: s.startsAt,
              endsAt: s.endsAt,
              localDate: new Date(`${s.localDate}T00:00:00.000Z`),
              scheduleVersion: { increment: 1 },
            }
          : {}),
        updatedById: actor.employeeId,
      },
    });

    if (scheduleChanged && c.category !== "PERSONAL") {
      // Date/time changes need everyone (except the organiser) to reconfirm.
      await tx.commitmentParticipant.updateMany({
        where: {
          commitmentId: id,
          removedAt: null,
          isOrganiser: false,
          status: "ACCEPTED",
        },
        data: { status: "PENDING", respondedAt: null },
      });
    }
    await syncOccurrences(tx, id);

    if (c.category !== "PERSONAL") {
      const recipients = active
        .filter((p) => p.employeeId !== actor.employeeId)
        .map((p) => p.employeeId);
      await notify(
        tx,
        recipients,
        scheduleChanged
          ? {
              type: "RESCHEDULED",
              commitmentId: id,
              title: `Rescheduled: ${input.title}`,
              body: `Now ${whenText(s)}. Please confirm whether you can attend.`,
            }
          : {
              type: "UPDATED",
              commitmentId: id,
              title: `Updated: ${input.title}`,
              body: `${actor.fullName} updated the details. Your response is unchanged.`,
            },
      );
      await audit(
        tx,
        actor.employeeId,
        scheduleChanged ? "COMMITMENT_RESCHEDULED" : "COMMITMENT_UPDATED",
        id,
        {
          changedFields,
          ...(scheduleChanged
            ? {
                from: {
                  startsAt: c.startsAt.toISOString(),
                  endsAt: c.endsAt.toISOString(),
                  allDay: c.allDay,
                },
                to: {
                  startsAt: s.startsAt.toISOString(),
                  endsAt: s.endsAt.toISOString(),
                  allDay: s.allDay,
                },
              }
            : {}),
        },
      );
      if (overridden.length)
        await audit(tx, actor.employeeId, "CONFLICT_OVERRIDDEN", id, {
          on: "reschedule",
          ...overrideAuditDetails(overridden),
        });
    }
    return { id, changed: changedFields };
  }, TX_OPTIONS);
}

/* ─────────────────────── cancel / delete ─────────────────────── */

/** Personal: permanently deleted by the owner. Organisational: cancelled (record kept). */
export async function cancelCommitment(actor: Actor, id: string) {
  return prisma.$transaction(async (tx) => {
    const { c } = await requireManage(tx, actor, id);
    if (c.category === "PERSONAL") {
      await tx.commitment.delete({ where: { id } });
      return { id, deleted: true };
    }
    await tx.commitment.update({
      where: { id },
      data: {
        status: "CANCELLED",
        cancelledAt: new Date(),
        cancelledById: actor.employeeId,
        updatedById: actor.employeeId,
      },
    });
    await cancelOccurrences(tx, id);
    const recipients = c.participants
      .filter((p) => !p.removedAt && p.employeeId !== actor.employeeId)
      .map((p) => p.employeeId);
    await notify(tx, recipients, {
      type: "CANCELLED",
      commitmentId: id,
      title: `Cancelled: ${c.title}`,
      body: `${c.title} on ${whenText(c)} has been cancelled. The time is free again.`,
    });
    await audit(tx, actor.employeeId, "COMMITMENT_CANCELLED", id, {
      startsAt: c.startsAt.toISOString(),
    });
    return { id, cancelled: true };
  }, TX_OPTIONS);
}

/* ───────────────────────────── respond ───────────────────────────── */

export async function respond(actor: Actor, id: string, body: unknown) {
  const response = (body as { response?: string })?.response;
  if (response !== "ACCEPTED" && response !== "DECLINED")
    throw invalid({ response: "Choose accept or decline." });

  return prisma.$transaction(async (tx) => {
    // Serialises double clicks / two tabs: the second request sees the new status and stops.
    await lockEmployees(tx, [actor.employeeId]);
    const { c } = await loadFacts(tx, id);
    const me = c.participants.find(
      (p) => p.employeeId === actor.employeeId && !p.removedAt,
    );
    if (!me || c.category === "PERSONAL") throw notFound();
    if (c.status === "CANCELLED")
      throw new CalendarError(
        409,
        "cancelled",
        "This commitment has been cancelled.",
      );
    if (me.status === response) return { id, status: response };

    if (response === "ACCEPTED" && me.status === "DECLINED") {
      // Re-accepting must win its time back: fresh strict conflict check.
      await assertNoConflicts(tx, actor, [actor.employeeId], c, id);
    }
    await tx.commitmentParticipant.update({
      where: { id: me.id },
      data: { status: response, respondedAt: new Date() },
    });
    await syncOccurrences(tx, id, [actor.employeeId]);

    const managers = await currentManagers(tx, c);
    managers.delete(actor.employeeId);
    await notify(tx, managers, {
      type: response === "ACCEPTED" ? "ACCEPTED" : "DECLINED",
      commitmentId: id,
      title: `${actor.fullName} ${response === "ACCEPTED" ? "accepted" : "declined"}`,
      body: `${c.title} on ${whenText(c)}.`,
    });
    await audit(
      tx,
      actor.employeeId,
      response === "ACCEPTED" ? "PARTICIPANT_ACCEPTED" : "PARTICIPANT_DECLINED",
      id,
      {
        previous: me.status,
      },
    );
    return { id, status: response };
  }, TX_OPTIONS);
}

/* ─────────────────────────── participants ─────────────────────────── */

export async function addParticipants(actor: Actor, id: string, body: unknown) {
  const ids = (body as { employeeIds?: unknown })?.employeeIds;
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 500 ||
    new Set(ids).size !== ids.length ||
    !ids.every((x) => typeof x === "string")
  ) {
    throw invalid({ participantIds: "Choose valid participants." });
  }
  return prisma.$transaction(async (tx) => {
    const { c } = await requireManage(tx, actor, id);
    if (c.category === "PERSONAL")
      throw invalid({
        participantIds: "Personal commitments have no participants.",
      });
    const eligible = new Set(
      (
        await eligiblePeople(
          actor,
          c.category,
          c.projectId ?? c.departmentId,
          tx,
        )
      ).map((p) => p.id),
    );
    if (ids.some((e: string) => !eligible.has(e))) {
      throw new CalendarError(
        403,
        "not_eligible",
        "Some selected people cannot be assigned from this scope.",
      );
    }
    const current = new Map(c.participants.map((p) => [p.employeeId, p]));
    const toAdd = (ids as string[]).filter(
      (e) => !current.get(e) || current.get(e)!.removedAt,
    );
    if (!toAdd.length)
      throw invalid({
        participantIds: "These people are already participants.",
      });

    await lockEmployees(tx, toAdd);
    await assertNoConflicts(tx, actor, toAdd, c, id);
    for (const employeeId of toAdd) {
      await tx.commitmentParticipant.upsert({
        where: { commitmentId_employeeId: { commitmentId: id, employeeId } },
        create: { commitmentId: id, employeeId, addedById: actor.employeeId },
        update: {
          removedAt: null,
          removedById: null,
          status: "PENDING",
          respondedAt: null,
          addedById: actor.employeeId,
          addedAt: new Date(),
        },
      });
    }
    await syncOccurrences(tx, id, toAdd);
    await notify(tx, toAdd, {
      type: "ASSIGNED",
      commitmentId: id,
      title: `New commitment: ${c.title}`,
      body: `${actor.fullName} added you to ${c.title} on ${whenText(c)}. Please accept or decline.`,
    });
    await audit(tx, actor.employeeId, "PARTICIPANTS_ADDED", id, {
      employeeIds: toAdd,
    });
    return { id, added: toAdd.length };
  }, TX_OPTIONS);
}

export async function removeParticipant(
  actor: Actor,
  id: string,
  employeeId: string,
) {
  return prisma.$transaction(async (tx) => {
    const { c } = await requireManage(tx, actor, id);
    const p = c.participants.find(
      (x) => x.employeeId === employeeId && !x.removedAt,
    );
    if (!p || c.category === "PERSONAL")
      throw new CalendarError(
        404,
        "not_found",
        "That person is not a participant.",
      );
    await tx.commitmentParticipant.update({
      where: { id: p.id },
      data: { removedAt: new Date(), removedById: actor.employeeId },
    });
    await cancelOccurrences(tx, id, employeeId);
    if (employeeId !== actor.employeeId) {
      await notify(tx, [employeeId], {
        type: "REMOVED",
        commitmentId: id,
        title: `Removed from: ${c.title}`,
        body: `You no longer need to attend ${c.title} on ${whenText(c)}.`,
      });
    }
    await audit(tx, actor.employeeId, "PARTICIPANT_REMOVED", id, {
      employeeId,
    });
    return { id, removed: employeeId };
  }, TX_OPTIONS);
}

/* ───────────────────────────── reminders ───────────────────────────── */

/**
 * scope "shared": replaces the shared schedule (managers only).
 * scope "mine": replaces the caller's own reminders (any current participant;
 * for personal commitments, the owner). Other people's rules are never read.
 */
export async function setReminders(actor: Actor, id: string, body: unknown) {
  const b = (body ?? {}) as { scope?: string; offsets?: unknown };
  const errors: FieldErrors = {};
  const offsets = validateOffsets(b.offsets, errors);
  if (Object.keys(errors).length) throw invalid(errors);
  if (b.scope !== "shared" && b.scope !== "mine")
    throw invalid({ scope: "Choose which reminders to change." });

  return prisma.$transaction(async (tx) => {
    const loaded =
      b.scope === "shared"
        ? await requireManage(tx, actor, id)
        : await loadFacts(tx, id);
    const c = loaded.c;
    if (b.scope === "shared" && c.category === "PERSONAL")
      throw invalid({ scope: "Personal commitments use your own reminders." });
    const me = c.participants.find(
      (p) => p.employeeId === actor.employeeId && !p.removedAt,
    );
    if (b.scope === "mine" && !me) throw notFound();
    if (c.status === "CANCELLED")
      throw new CalendarError(
        409,
        "cancelled",
        "This commitment has been cancelled.",
      );

    // Serialise reminder edits per commitment.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar-reminders:" + id}))`;
    const target: ReminderTarget = {
      allDay: c.allDay,
      start: c.startsAt,
      dateKey: todayKey(c.startsAt),
    };
    if (c.allDay) target.dateKey = c.localDate.toISOString().slice(0, 10);
    const where =
      b.scope === "shared"
        ? { commitmentId: id, scope: "SHARED" as const }
        : {
            commitmentId: id,
            scope: "INDIVIDUAL" as const,
            employeeId: actor.employeeId,
          };
    const existing = new Set(
      (
        await tx.reminderRule.findMany({
          where,
          select: { offsetMinutes: true },
        })
      ).map((r) => r.offsetMinutes),
    );
    // My reminders may not repeat a shared interval (C43).
    const shared =
      b.scope === "mine" && c.category !== "PERSONAL"
        ? (
            await tx.reminderRule.findMany({
              where: { commitmentId: id, scope: "SHARED" },
              select: { offsetMinutes: true },
            })
          ).map((r) => r.offsetMinutes)
        : [];
    for (const [i, offset] of offsets.entries()) {
      // Unchanged past reminders may stay (they were already sent); new ones must be in the future.
      if (existing.has(offset)) continue;
      // No new attendance reminders while declined (C44).
      if (b.scope === "mine" && me?.status === "DECLINED") {
        throw new CalendarError(
          409,
          "declined",
          "You declined this commitment. Accept it to add reminders.",
        );
      }
      if (shared.includes(offset))
        throw invalid({
          reminders: `${describeOffset(offset)} is already a shared reminder.`,
        });
      const problem = checkReminder(
        offset,
        offsets.slice(0, i),
        target,
        new Date(),
      );
      if (problem)
        throw invalid({
          reminders:
            problem === "in_past"
              ? `${describeOffset(offset)} has already passed.`
              : "That reminder is already set.",
        });
    }

    await tx.reminderRule.deleteMany({ where });
    if (offsets.length) {
      await tx.reminderRule.createMany({
        data: offsets.map((offsetMinutes) => ({
          ...where,
          employeeId: b.scope === "shared" ? null : actor.employeeId,
          offsetMinutes,
          createdById: actor.employeeId,
        })),
      });
    }
    await syncOccurrences(
      tx,
      id,
      b.scope === "shared" ? undefined : [actor.employeeId],
    );
    if (b.scope === "shared") {
      await audit(tx, actor.employeeId, "SHARED_REMINDERS_CHANGED", id, {
        offsets,
      });
    }
    return { id, offsets };
  }, TX_OPTIONS);
}
