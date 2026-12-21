/*
 * Shared fixture for Calendar tests that run against a real PostgreSQL
 * database. Used only when CALENDAR_TEST_DATABASE_URL points at an ISOLATED,
 * already-migrated test database (for example a local `npx prisma dev`
 * server). Every row it adds uses a random tag and is removed afterwards.
 * Never point it at a shared, demonstration or production database.
 */
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { addDaysToKey, colomboDateKey } from "@/lib/calendar/time";
import type { Actor } from "@/server/calendar/core";

export const CALENDAR_DB_URL = process.env.CALENDAR_TEST_DATABASE_URL;

export interface CalendarFixture {
  db: PrismaClient;
  tag: string;
  ids: Record<string, string>;
  actor: (key: string) => Promise<Actor>;
  /** A Colombo date `days` from today (future dates pass the not-in-the-past rule). */
  day: (days: number) => string;
  cleanup: () => Promise<void>;
}

/**
 * People: head (Head of Tech), pm (PM of Alpha, member of Bravo), pm2 (PM of
 * Bravo), dev (Alpha and Bravo), dev2 and qa (Alpha), hr and outsider (other
 * department).
 */
export async function createCalendarFixture(): Promise<CalendarFixture> {
  // server/* modules use the app's shared client, so point it here first
  process.env.DATABASE_URL = CALENDAR_DB_URL;
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: CALENDAR_DB_URL! }),
  });
  const tag = `c${randomUUID().slice(0, 8)}`;
  const ids: Record<string, string> = {};

  const dept = await db.department.create({ data: { name: `${tag} Tech` } });
  const other = await db.department.create({ data: { name: `${tag} Other` } });
  ids.dept = dept.id;
  ids.otherDept = other.id;
  const make = async (
    key: string,
    departmentId = dept.id,
    systemRole:
      "EMPLOYEE" | "PROJECT_MANAGER" | "DEPARTMENT_HEAD" | "HR" = "EMPLOYEE",
  ) => {
    const p = await db.employeeProfile.create({
      data: {
        employeeNo: `${tag}-${key}`,
        fullName: `${key[0].toUpperCase()}${key.slice(1)} ${tag}`,
        email: `${key}.${tag}@example.test`,
        jobTitle: key,
        departmentId,
        systemRole,
      },
    });
    ids[key] = p.id;
  };
  await make("head", dept.id, "DEPARTMENT_HEAD");
  await make("pm", dept.id, "PROJECT_MANAGER");
  await make("pm2", dept.id, "PROJECT_MANAGER");
  for (const key of ["dev", "dev2", "qa"]) await make(key);
  await make("hr", other.id, "HR");
  await make("outsider", other.id);
  await db.department.update({
    where: { id: dept.id },
    data: { headId: ids.head },
  });
  for (const [key, manager, members] of [
    ["alpha", "pm", ["dev", "dev2", "qa"]],
    ["bravo", "pm2", ["dev", "pm"]],
  ] as const) {
    const project = await db.project.create({
      data: {
        code: `${tag}${key}`.slice(0, 20),
        name: `${key} ${tag}`,
        departmentId: dept.id,
        managerId: ids[manager],
      },
    });
    ids[key] = project.id;
    for (const m of members)
      await db.projectAssignment.create({
        data: {
          projectId: project.id,
          employeeId: ids[m],
          assignedById: ids.head,
        },
      });
  }

  /** Current authority from records, like requireActor() (no session needed). */
  const actor = async (key: string): Promise<Actor> => {
    const e = await db.employeeProfile.findUniqueOrThrow({
      where: { id: ids[key] },
    });
    const [managed, headed, assignments, grant] = await Promise.all([
      db.project.findMany({
        where: { managerId: e.id, isActive: true },
        select: { id: true },
      }),
      db.department.findUnique({
        where: { headId: e.id },
        select: {
          id: true,
          projects: { where: { isActive: true }, select: { id: true } },
        },
      }),
      db.projectAssignment.findMany({
        where: { employeeId: e.id, project: { isActive: true } },
        select: { projectId: true },
      }),
      db.calendarCompanyGrant.findFirst({
        where: { employeeId: e.id, revokedAt: null },
        select: { id: true },
      }),
    ]);
    return {
      employeeId: e.id,
      fullName: e.fullName,
      systemRole: e.systemRole,
      departmentId: e.departmentId,
      isActive: e.isActive,
      managedProjectIds: managed.map((p) => p.id),
      headedDepartmentId: headed?.id ?? null,
      headedDeptProjectIds: headed?.projects.map((p) => p.id) ?? [],
      memberProjectIds: assignments.map((a) => a.projectId),
      hasCompanyAuthority: !!grant,
    };
  };

  const day = (days: number) => addDaysToKey(colomboDateKey(new Date()), days);

  const cleanup = async () => {
    const people = Object.entries(ids)
      .filter(([k]) => !["dept", "otherDept", "alpha", "bravo"].includes(k))
      .map(([, v]) => v);
    const commitments = await db.commitment.findMany({
      where: {
        OR: [
          { createdById: { in: people } },
          { participants: { some: { employeeId: { in: people } } } },
        ],
      },
      select: { id: true },
    });
    const cids = commitments.map((c) => c.id);
    await db.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: people } }, { entityId: { in: cids } }] },
    });
    await db.calendarNotification.deleteMany({
      where: { recipientId: { in: people } },
    });
    await db.commitment.deleteMany({ where: { id: { in: cids } } });
    await db.calendarCompanyGrant.deleteMany({
      where: { employeeId: { in: people } },
    });
    await db.projectAssignment.deleteMany({
      where: { projectId: { in: [ids.alpha, ids.bravo] } },
    });
    await db.project.deleteMany({
      where: { id: { in: [ids.alpha, ids.bravo] } },
    });
    await db.department.update({
      where: { id: ids.dept },
      data: { headId: null },
    });
    await db.employeeProfile.deleteMany({ where: { id: { in: people } } });
    await db.department.deleteMany({
      where: { id: { in: [ids.dept, ids.otherDept] } },
    });
    await db.$disconnect();
  };

  return { db, tag, ids, actor, day, cleanup };
}
