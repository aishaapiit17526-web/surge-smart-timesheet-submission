// Server-only. Read paths. Privacy is enforced in the queries themselves:
// private fields are only fetched for commitments the viewer may see.
import { unstable_rethrow } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { loadLoggableProjects } from "@/lib/timesheet/load";
import {
  canManage,
  canViewDetails,
  creatableScopes,
  dhMayAssign,
  type Category,
  type CommitmentFacts,
} from "@/lib/calendar/permissions";
import { commitmentBlocksTime } from "@/lib/calendar/conflicts";
import type { CommitmentKind } from "@/lib/calendar/kinds";
import {
  describeOffset,
  reminderFireAt,
  type ReminderTarget,
} from "@/lib/calendar/reminders";
import { addDaysToKey, colomboDayBounds, isDateKey } from "@/lib/calendar/time";
import { CalendarError, notFound, type Actor } from "./core";
import { eligiblePeople, stillInScope } from "./scope";

export interface CalendarItem {
  /** null for Busy blocks: no id, title or details are ever sent for them. */
  id: string | null;
  busy: boolean;
  category: Category | null;
  /** Only for commitments the viewer may see (never on Busy blocks). */
  kind?: CommitmentKind;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  reservesWholeDay: boolean;
  scopeName: string | null;
  myStatus?: "PENDING" | "ACCEPTED" | "DECLINED";
  isOrganiser?: boolean;
}

export type Viewing =
  | { kind: "me" }
  | { kind: "project"; id: string }
  | { kind: "department"; id: string }
  | { kind: "organisation" }
  | { kind: "employee"; id: string };

const MAX_RANGE_DAYS = 42;

export function parseRange(from: string | null, to: string | null) {
  if (
    !from ||
    !to ||
    !isDateKey(from) ||
    !isDateKey(to) ||
    to < from ||
    addDaysToKey(from, MAX_RANGE_DAYS) < to
  ) {
    throw new CalendarError(400, "bad_range", "Choose a valid date range.");
  }
  return { start: colomboDayBounds(from).start, end: colomboDayBounds(to).end };
}

const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

/* ───────────────────────────── scopes ───────────────────────────── */

export async function calendarScopes(actor: Actor) {
  const scopes = creatableScopes(actor);
  const viewProjectIds = [
    ...new Set([...actor.managedProjectIds, ...actor.headedDeptProjectIds]),
  ];
  const [projects, department, me, workProjects] = await Promise.all([
    prisma.project.findMany({
      where: { id: { in: viewProjectIds } },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
    actor.headedDepartmentId
      ? prisma.department.findUnique({
          where: { id: actor.headedDepartmentId },
          select: { id: true, name: true },
        })
      : null,
    prisma.employeeProfile.findUnique({
      where: { id: actor.employeeId },
      select: { jobTitle: true },
    }),
    loadLoggableProjects(actor.employeeId),
  ]);
  return {
    me: {
      id: actor.employeeId,
      fullName: actor.fullName,
      jobTitle: me?.jobTitle ?? "",
    },
    viewing: [
      { kind: "me", label: "My calendar" },
      ...projects.map((p) => ({ kind: "project", id: p.id, label: p.name })),
      ...(department
        ? [{ kind: "department", id: department.id, label: department.name }]
        : []),
      ...(actor.hasCompanyAuthority
        ? [{ kind: "organisation", label: "Whole organisation" }]
        : []),
    ],
    create: {
      PERSONAL: scopes.PERSONAL,
      PROJECT: projects.filter((p) => scopes.PROJECT.includes(p.id)),
      DEPARTMENT:
        department && scopes.DEPARTMENT.includes(department.id)
          ? [department]
          : [],
      COMPANY: scopes.COMPANY,
    },
    /** Projects the person's own work can be for */
    workProjects: workProjects.map(({ id, name }) => ({ id, name })),
    isItAdmin: actor.systemRole === "IT_ADMIN",
  };
}

/* ───────────────────────────── my calendar ───────────────────────────── */

export async function myCalendar(
  actor: Actor,
  start: Date,
  end: Date,
): Promise<CalendarItem[]> {
  const now = Date.now();
  const projectIds = myCalendarProjectIds(actor);
  const rows = await prisma.commitmentParticipant.findMany({
    where: {
      employeeId: actor.employeeId,
      removedAt: null,
      commitment: {
        status: "ACTIVE",
        startsAt: { lt: end },
        endsAt: { gt: start },
      },
    },
    select: {
      status: true,
      isOrganiser: true,
      commitment: {
        select: {
          id: true,
          category: true,
          kind: true,
          title: true,
          startsAt: true,
          endsAt: true,
          allDay: true,
          reservesWholeDay: true,
          projectId: true,
          departmentId: true,
          createdById: true,
          project: { select: { name: true } },
          department: { select: { name: true } },
        },
      },
    },
    orderBy: { commitment: { startsAt: "asc" } },
  });
  return rows
    .filter(({ commitment: c }) => stillOnMyCalendar(actor, c, projectIds, now))
    .map(({ commitment: c, status, isOrganiser }) => ({
      id: c.id,
      busy: false,
      category: c.category,
      kind: c.kind,
      title: c.title,
      start: c.startsAt.toISOString(),
      end: c.endsAt.toISOString(),
      allDay: c.allDay,
      reservesWholeDay: c.reservesWholeDay,
      scopeName: c.project?.name ?? c.department?.name ?? null,
      myStatus: status,
      isOrganiser,
    }));
}

/**
 * Removed project members / department movers lose FUTURE access only, so a
 * participant row alone isn't enough for a commitment that hasn't ended.
 */
export function stillOnMyCalendar(
  actor: Pick<Actor, "employeeId" | "departmentId" | "headedDepartmentId">,
  c: {
    endsAt: Date;
    createdById: string;
    category: Category;
    projectId: string | null;
    departmentId: string | null;
  },
  /** The actor's member, managed and headed-department project ids */
  projectIds: ReadonlySet<string>,
  now: number,
): boolean {
  if (c.endsAt.getTime() <= now || c.createdById === actor.employeeId) return true;
  if (c.category === "PROJECT") return !!c.projectId && projectIds.has(c.projectId);
  if (c.category === "DEPARTMENT") {
    return (
      c.departmentId === actor.departmentId ||
      c.departmentId === actor.headedDepartmentId
    );
  }
  return true;
}

/** The project ids whose commitments stay on an actor's own calendar */
export function myCalendarProjectIds(actor: Actor): Set<string> {
  return new Set([
    ...actor.memberProjectIds,
    ...actor.managedProjectIds,
    ...actor.headedDeptProjectIds,
  ]);
}

/* ───────────────────────────── team views ───────────────────────────── */

async function rowsFor(actor: Actor, viewing: Viewing) {
  switch (viewing.kind) {
    case "project":
      if (
        !actor.managedProjectIds.includes(viewing.id) &&
        !actor.headedDeptProjectIds.includes(viewing.id)
      )
        break;
      return eligiblePeople(actor, "PROJECT", viewing.id);
    case "department":
      if (actor.headedDepartmentId !== viewing.id) break;
      return eligiblePeople(actor, "DEPARTMENT", viewing.id);
    case "organisation":
      if (!actor.hasCompanyAuthority) break;
      return eligiblePeople(actor, "COMPANY", null);
    case "employee": {
      if (await canViewEmployee(actor, viewing.id)) {
        const e = await prisma.employeeProfile.findUnique({
          where: { id: viewing.id },
          select: {
            id: true,
            fullName: true,
            jobTitle: true,
            departmentId: true,
          },
        });
        if (e) return [{ ...e, projectRole: null }];
      }
      break;
    }
    case "me":
      return [];
  }
  // Same answer for "does not exist" and "not yours": no probing by id.
  throw new CalendarError(
    404,
    "not_found",
    "That calendar is not available to you.",
  );
}

/** Individual calendars: only people inside one of the viewer's own scopes. */
export async function canViewEmployee(
  actor: Actor,
  employeeId: string,
): Promise<boolean> {
  if (employeeId === actor.employeeId) return true;
  if (actor.hasCompanyAuthority) return true;
  const e = await prisma.employeeProfile.findUnique({
    where: { id: employeeId },
    select: {
      isActive: true,
      departmentId: true,
      assignments: { select: { projectId: true } },
      managedProjects: { where: { isActive: true }, select: { id: true } },
    },
  });
  if (!e || !e.isActive) return false;
  if (actor.headedDepartmentId && e.departmentId === actor.headedDepartmentId)
    return true;
  const theirProjects = new Set([
    ...e.assignments.map((a) => a.projectId),
    ...e.managedProjects.map((p) => p.id),
  ]);
  if (actor.managedProjectIds.some((p) => theirProjects.has(p))) return true;
  // DH Option A: PMs of the DH's department projects are also in scope.
  return e.managedProjects.some((p) =>
    actor.headedDeptProjectIds.includes(p.id),
  );
}

export async function teamCalendar(
  actor: Actor,
  viewing: Viewing,
  start: Date,
  end: Date,
) {
  const people = await rowsFor(actor, viewing);
  const ids = people.map((p) => p.id);

  // Phase 1: minimal facts only (no titles, notes, locations or links).
  const rows = await prisma.commitmentParticipant.findMany({
    where: {
      employeeId: { in: ids },
      removedAt: null,
      status: { not: "DECLINED" },
      commitment: {
        status: "ACTIVE",
        startsAt: { lt: end },
        endsAt: { gt: start },
      },
    },
    select: {
      employeeId: true,
      commitment: {
        select: {
          id: true,
          category: true,
          projectId: true,
          departmentId: true,
          createdById: true,
          startsAt: true,
          endsAt: true,
          allDay: true,
          reservesWholeDay: true,
        },
      },
    },
  });
  const commitmentIds = [...new Set(rows.map((r) => r.commitment.id))];
  const mine = new Set(
    (
      await prisma.commitmentParticipant.findMany({
        where: {
          employeeId: actor.employeeId,
          removedAt: null,
          commitmentId: { in: commitmentIds },
        },
        select: { commitmentId: true },
      })
    ).map((r) => r.commitmentId),
  );
  const visible = commitmentIds.filter((id) => {
    const c = rows.find((r) => r.commitment.id === id)!.commitment;
    return canViewDetails(actor, c, mine.has(id));
  });

  // Phase 2: details only for visible commitments.
  const details = new Map(
    (
      await prisma.commitment.findMany({
        where: { id: { in: visible } },
        select: {
          id: true,
          kind: true,
          title: true,
          project: { select: { name: true } },
          department: { select: { name: true } },
        },
      })
    ).map((c) => [c.id, c]),
  );

  const items: Record<string, CalendarItem[]> = Object.fromEntries(
    ids.map((id) => [id, []]),
  );
  for (const { employeeId, commitment: c } of rows) {
    const d = details.get(c.id);
    if (d) {
      items[employeeId].push({
        id: c.id,
        busy: false,
        category: c.category,
        kind: d.kind,
        title: d.title,
        start: c.startsAt.toISOString(),
        end: c.endsAt.toISOString(),
        allDay: c.allDay,
        reservesWholeDay: c.reservesWholeDay,
        scopeName: d.project?.name ?? d.department?.name ?? null,
      });
    } else if (commitmentBlocksTime(c.allDay, c.reservesWholeDay)) {
      items[employeeId].push({
        id: null,
        busy: true,
        category: null,
        title: "Busy",
        start: c.startsAt.toISOString(),
        end: c.endsAt.toISOString(),
        allDay: c.allDay,
        reservesWholeDay: c.reservesWholeDay,
        scopeName: null,
      });
    }
  }
  for (const list of Object.values(items))
    list.sort((a, b) => a.start.localeCompare(b.start));

  return {
    rows: people.map((p) => ({
      id: p.id,
      fullName: p.fullName,
      jobTitle: p.jobTitle,
      projectRole: p.projectRole,
    })),
    items,
  };
}

/* ───────────────────────────── detail ───────────────────────────── */

export async function commitmentDetail(actor: Actor, id: string) {
  const c = await prisma.commitment.findUnique({
    where: { id },
    include: {
      workProject: { select: { id: true, name: true } },
      project: {
        select: {
          id: true,
          name: true,
          departmentId: true,
          managerId: true,
          isActive: true,
        },
      },
      department: { select: { name: true } },
      createdBy: { select: { fullName: true } },
      participants: {
        where: { removedAt: null },
        include: {
          employee: {
            select: { fullName: true, jobTitle: true, departmentId: true },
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
    participants: c.participants.map((p) => ({
      employeeId: p.employeeId,
      departmentId: p.employee.departmentId,
    })),
    project: c.project,
  };
  let me = c.participants.find((p) => p.employeeId === actor.employeeId);
  const manage = canManage(actor, facts);
  // Removed project members / department movers lose access to FUTURE commitments.
  if (
    me &&
    !manage.allowed &&
    c.createdById !== actor.employeeId &&
    c.endsAt.getTime() > Date.now() &&
    !(await stillInScope(actor.employeeId, actor.departmentId, c))
  ) {
    me = undefined;
  }
  const managerView =
    manage.allowed ||
    (!manage.allowed && manage.reason === "read_only_out_of_scope");
  if (!me && !managerView && !canViewDetails(actor, c, false)) throw notFound();
  if (c.category === "PERSONAL" && c.createdById !== actor.employeeId)
    throw notFound();

  // Reminders: shared schedule + ONLY the caller's own individual reminders.
  const rules = await prisma.reminderRule.findMany({
    where: {
      commitmentId: id,
      OR: [
        { scope: "SHARED" },
        { scope: "INDIVIDUAL", employeeId: actor.employeeId },
      ],
    },
    select: { scope: true, offsetMinutes: true },
    orderBy: { offsetMinutes: "desc" },
  });
  const delivered = new Set(
    (
      await prisma.reminderOccurrence.findMany({
        where: {
          commitmentId: id,
          employeeId: actor.employeeId,
          status: "DELIVERED",
        },
        select: { fireAt: true },
      })
    ).map((o) => o.fireAt.getTime()),
  );
  const target: ReminderTarget = {
    allDay: c.allDay,
    start: c.startsAt,
    dateKey: dateOnly(c.localDate),
  };
  const reminder = (r: { offsetMinutes: number }) => {
    const at = reminderFireAt(target, r.offsetMinutes);
    return {
      offsetMinutes: r.offsetMinutes,
      label: describeOffset(r.offsetMinutes),
      fireAt: at.toISOString(),
      sent: delivered.has(at.getTime()),
      passed: at.getTime() <= Date.now(),
    };
  };

  // Participants: full list with responses for managers; in-scope only (plus a
  // count) for a read-only DH; count only for everyone else.
  let participants: {
    id: string;
    fullName: string;
    jobTitle: string;
    status: string;
    isOrganiser: boolean;
  }[] = [];
  let hiddenCount = 0;
  if (manage.allowed) {
    participants = c.participants.map((p) => ({
      id: p.employeeId,
      fullName: p.employee.fullName,
      jobTitle: p.employee.jobTitle,
      status: p.status,
      isOrganiser: p.isOrganiser,
    }));
  } else if (managerView && c.project) {
    for (const p of c.participants) {
      if (
        p.employeeId === actor.employeeId ||
        dhMayAssign(actor, c.project, {
          employeeId: p.employeeId,
          departmentId: p.employee.departmentId,
        })
      ) {
        participants.push({
          id: p.employeeId,
          fullName: p.employee.fullName,
          jobTitle: p.employee.jobTitle,
          status: p.status,
          isOrganiser: p.isOrganiser,
        });
      } else hiddenCount += 1;
    }
  }

  return {
    id: c.id,
    category: c.category,
    kind: c.kind,
    // Personal details are only ever loaded for their owner
    countsAsWork: c.countsAsWork,
    workCategory: c.workCategory,
    workProject: c.workProject,
    status: c.status,
    title: c.title,
    description: c.description,
    location: c.location,
    meetingUrl: c.meetingUrl,
    start: c.startsAt.toISOString(),
    end: c.endsAt.toISOString(),
    localDate: dateOnly(c.localDate),
    allDay: c.allDay,
    reservesWholeDay: c.reservesWholeDay,
    scope: c.project
      ? { kind: "project", id: c.project.id, name: c.project.name }
      : c.departmentId
        ? {
            kind: "department",
            id: c.departmentId,
            name: c.department?.name ?? "",
          }
        : null,
    organiser: c.createdBy.fullName,
    participantCount: c.participants.length,
    participants,
    hiddenParticipantCount: hiddenCount,
    me: me ? { status: me.status, isOrganiser: me.isOrganiser } : null,
    sharedReminders: rules.filter((r) => r.scope === "SHARED").map(reminder),
    myReminders: rules.filter((r) => r.scope === "INDIVIDUAL").map(reminder),
    permissions: {
      canManage: manage.allowed && c.status === "ACTIVE",
      readOnlyReason: manage.allowed
        ? null
        : managerView
          ? "read_only_out_of_scope"
          : null,
      canRespond: !!me && c.category !== "PERSONAL" && c.status === "ACTIVE",
      canEditOwnReminders: !!me && c.status === "ACTIVE",
      canEditShared:
        manage.allowed && c.category !== "PERSONAL" && c.status === "ACTIVE",
    },
  };
}

/* ───────────────────────────── notifications ───────────────────────────── */

/**
 * Unread Calendar notifications, for the badge on main's existing Calendar
 * sidebar item (AppSidebar `counts`). The caller passes the signed-in
 * employee's own id. Never throws: a Calendar problem must not break the app
 * shell on every page, so it shows no badge instead.
 */
export async function unreadCalendarCount(employeeId: string): Promise<number> {
  try {
    return await prisma.calendarNotification.count({
      where: { recipientId: employeeId, readAt: null },
    });
  } catch (error) {
    unstable_rethrow(error);
    const code = (error as { code?: unknown })?.code;
    console.error(
      "[calendar] unread count failed",
      typeof code === "string" ? code : "",
    );
    return 0;
  }
}

export async function listNotifications(
  actor: Actor,
  opts: { limit: number; before?: string; unreadOnly?: boolean },
) {
  const where = {
    recipientId: actor.employeeId,
    ...(opts.unreadOnly ? { readAt: null } : {}),
    ...(opts.before && !Number.isNaN(Date.parse(opts.before))
      ? { createdAt: { lt: new Date(opts.before) } }
      : {}),
  };
  const [items, unread] = await Promise.all([
    prisma.calendarNotification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: Math.min(Math.max(opts.limit, 1), 50),
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        commitmentId: true,
        linkPath: true,
        readAt: true,
        createdAt: true,
      },
    }),
    prisma.calendarNotification.count({
      where: { recipientId: actor.employeeId, readAt: null },
    }),
  ]);
  return { items, unread };
}

export async function markNotifications(actor: Actor, body: unknown) {
  const b = (body ?? {}) as { ids?: unknown; all?: boolean };
  const now = new Date();
  if (b.all === true) {
    await prisma.calendarNotification.updateMany({
      where: { recipientId: actor.employeeId, readAt: null },
      data: { readAt: now },
    });
  } else if (
    Array.isArray(b.ids) &&
    b.ids.length <= 100 &&
    b.ids.every((x) => typeof x === "string")
  ) {
    // recipientId in the filter: nobody can mark someone else's notifications.
    await prisma.calendarNotification.updateMany({
      where: {
        id: { in: b.ids as string[] },
        recipientId: actor.employeeId,
        readAt: null,
      },
      data: { readAt: now },
    });
  } else {
    throw new CalendarError(
      422,
      "invalid",
      "Choose notifications to mark as read.",
    );
  }
  return { ok: true };
}
