// Server-only. Company-commitment authority grants (Calendar-specific; SystemRole untouched).
// Only active IT Admins may grant/revoke, never for themselves, and holding the
// IT_ADMIN role does NOT give company authority. Every change is audited.
import { prisma } from "@/lib/prisma";
import { CalendarError, TX_OPTIONS, audit, type Actor } from "./core";

function requireItAdmin(actor: Actor) {
  if (actor.systemRole !== "IT_ADMIN" || !actor.isActive) {
    throw new CalendarError(
      403,
      "not_authorised",
      "Only IT administrators can manage company commitment authority.",
    );
  }
}

export async function listGrants(actor: Actor) {
  requireItAdmin(actor);
  return prisma.calendarCompanyGrant.findMany({
    where: { revokedAt: null },
    select: {
      id: true,
      grantedAt: true,
      employee: { select: { id: true, fullName: true, jobTitle: true } },
    },
    orderBy: { grantedAt: "desc" },
  });
}

export async function changeGrant(actor: Actor, body: unknown) {
  requireItAdmin(actor);
  const { employeeId, action } = (body ?? {}) as {
    employeeId?: unknown;
    action?: unknown;
  };
  if (
    typeof employeeId !== "string" ||
    (action !== "grant" && action !== "revoke")
  ) {
    throw new CalendarError(
      422,
      "invalid",
      "Choose an employee and grant or revoke.",
    );
  }
  if (employeeId === actor.employeeId) {
    throw new CalendarError(
      403,
      "self_grant",
      "You cannot change your own company commitment authority.",
    );
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar-grant:" + employeeId}))`;
    const target = await tx.employeeProfile.findUnique({
      where: { id: employeeId },
      select: { isActive: true },
    });
    if (!target)
      throw new CalendarError(404, "not_found", "Employee not found.");
    const active = await tx.calendarCompanyGrant.findFirst({
      where: { employeeId, revokedAt: null },
    });
    if (action === "grant") {
      if (!target.isActive)
        throw new CalendarError(
          409,
          "inactive",
          "Only active employees can receive this authority.",
        );
      if (active)
        throw new CalendarError(
          409,
          "exists",
          "This employee already has company commitment authority.",
        );
      const grant = await tx.calendarCompanyGrant.create({
        data: { employeeId, grantedById: actor.employeeId },
      });
      await audit(
        tx,
        actor.employeeId,
        "COMPANY_AUTHORITY_GRANTED",
        grant.id,
        { employeeId },
        "CalendarCompanyGrant",
      );
      return { id: grant.id, granted: true };
    }
    if (!active)
      throw new CalendarError(
        409,
        "missing",
        "This employee has no active company commitment authority.",
      );
    // Takes effect immediately: authority is re-read from this table on every request.
    await tx.calendarCompanyGrant.update({
      where: { id: active.id },
      data: { revokedAt: new Date(), revokedById: actor.employeeId },
    });
    await audit(
      tx,
      actor.employeeId,
      "COMPANY_AUTHORITY_REVOKED",
      active.id,
      { employeeId },
      "CalendarCompanyGrant",
    );
    return { id: active.id, revoked: true };
  }, TX_OPTIONS);
}
