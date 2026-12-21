// Server-only: imported by route handlers and server components, never by client components.
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  Prisma,
  type CalendarNotificationType,
  type SystemRole,
} from "@/generated/prisma/client";
import type { ActorContext } from "@/lib/calendar/permissions";
import type { FieldErrors } from "@/lib/calendar/validation";

export type Tx = Prisma.TransactionClient;

export interface Actor extends ActorContext {
  fullName: string;
  systemRole: SystemRole;
}

export interface ConflictView {
  employeeId: string;
  employeeName: string;
  start: string;
  end: string;
  /** Title only when the requester may see it; otherwise "Busy". */
  label: string;
}

export class CalendarError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: {
      fieldErrors?: FieldErrors;
      conflicts?: ConflictView[];
      /** On a booking conflict: whether the caller may resend with allowConflicts: true */
      canOverride?: boolean;
    } = {},
  ) {
    super(message);
  }
}

export const notFound = () =>
  // Same response whether the record is missing or not visible: no existence leaks.
  new CalendarError(
    404,
    "not_found",
    "This commitment is no longer available to you.",
  );

/** Transaction timeout (P2028), write conflict or deadlock (P2034), database unreachable or timed out (P1001, P1008). */
const BUSY_CODES = new Set(["P2028", "P2034", "P1001", "P1008"]);

/** Wraps a route handler body: JSON out, safe error messages, no private data in logs. */
export async function handle(
  fn: () => Promise<unknown>,
  status = 200,
): Promise<Response> {
  try {
    const data = await fn();
    return Response.json(data ?? { ok: true }, {
      status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    // Let Next.js handle its own signals (e.g. a route marked dynamic during the build).
    unstable_rethrow(error);
    if (error instanceof CalendarError) {
      return Response.json(
        { error: error.code, message: error.message, ...error.extra },
        { status: error.status, headers: { "Cache-Control": "no-store" } },
      );
    }
    // Prisma error codes carry no record data, so they are safe to log.
    const code =
      typeof (error as { code?: unknown })?.code === "string"
        ? (error as { code: string }).code
        : "";
    if (BUSY_CODES.has(code)) {
      // Transaction timed out waiting, or lost a write race: it was rolled back, so nothing was saved.
      console.warn("[calendar] busy", code);
      return Response.json(
        {
          error: "busy",
          message:
            "The calendar is busy right now. Nothing was saved. Please try again.",
        },
        {
          status: 503,
          headers: { "Cache-Control": "no-store", "Retry-After": "2" },
        },
      );
    }
    console.error(
      "[calendar] unexpected error",
      error instanceof Error ? error.name : typeof error,
      code,
    );
    return Response.json(
      {
        error: "server_error",
        message: "Something went wrong. Please try again.",
      },
      { status: 500 },
    );
  }
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new CalendarError(
      400,
      "bad_request",
      "The request body is not valid JSON.",
    );
  }
}

/**
 * Resolves the signed-in employee and their CURRENT authority from records.
 * Called on every protected request: nothing is trusted from the client.
 */
export async function requireActor(): Promise<Actor> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session)
    throw new CalendarError(
      401,
      "unauthenticated",
      "Please sign in to use Calendar.",
    );

  const employee = await prisma.employeeProfile.findUnique({
    where: { userId: session.user.id },
    select: {
      id: true,
      fullName: true,
      departmentId: true,
      isActive: true,
      systemRole: true,
    },
  });
  if (!employee || !employee.isActive) {
    throw new CalendarError(
      403,
      "inactive",
      "Your employee record is not active.",
    );
  }
  return actorFor(employee);
}

/**
 * An employee's CURRENT calendar authority, read from records. For server
 * code that already knows who is signed in (e.g. My timesheet).
 */
export async function actorFor(employee: {
  id: string;
  fullName: string;
  departmentId: string;
  isActive: boolean;
  systemRole: SystemRole;
}): Promise<Actor> {
  const [managed, headed, assignments, grant] = await Promise.all([
    prisma.project.findMany({
      where: { managerId: employee.id, isActive: true },
      select: { id: true },
    }),
    prisma.department.findUnique({
      where: { headId: employee.id },
      select: {
        id: true,
        projects: { where: { isActive: true }, select: { id: true } },
      },
    }),
    prisma.projectAssignment.findMany({
      where: { employeeId: employee.id, project: { isActive: true } },
      select: { projectId: true },
    }),
    prisma.calendarCompanyGrant.findFirst({
      where: { employeeId: employee.id, revokedAt: null },
      select: { id: true },
    }),
  ]);

  return {
    employeeId: employee.id,
    fullName: employee.fullName,
    systemRole: employee.systemRole,
    departmentId: employee.departmentId,
    isActive: employee.isActive,
    managedProjectIds: managed.map((p) => p.id),
    headedDepartmentId: headed?.id ?? null,
    headedDeptProjectIds: headed?.projects.map((p) => p.id) ?? [],
    memberProjectIds: assignments.map((a) => a.projectId),
    hasCompanyAuthority: !!grant,
  };
}

/**
 * Serialises bookings per employee for the rest of the transaction, so two
 * simultaneous requests cannot both pass the conflict check. Sorted to avoid
 * deadlocks.
 */
export async function lockEmployees(tx: Tx, employeeIds: Iterable<string>) {
  for (const id of [...new Set(employeeIds)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar:" + id}))`;
  }
}

/** Organisational audit events go to the shared AuditLog. Never pass private personal content. */
export async function audit(
  tx: Tx,
  actorId: string,
  action: string,
  entityId: string,
  details: Prisma.InputJsonValue,
  entityType = "Commitment",
) {
  await tx.auditLog.create({
    data: {
      actorId,
      action: `CALENDAR_${action}`,
      entityType,
      entityId,
      details,
    },
  });
}

export async function notify(
  tx: Tx,
  recipientIds: Iterable<string>,
  note: {
    type: CalendarNotificationType;
    commitmentId: string | null;
    title: string;
    body: string;
    dedupeKey?: (recipientId: string) => string;
  },
) {
  const data = [...new Set(recipientIds)].map((recipientId) => ({
    recipientId,
    type: note.type,
    commitmentId: note.commitmentId,
    title: note.title.slice(0, 300),
    body: note.body.slice(0, 1000),
    dedupeKey: note.dedupeKey?.(recipientId) ?? null,
  }));
  if (data.length)
    await tx.calendarNotification.createMany({ data, skipDuplicates: true });
}

export const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
