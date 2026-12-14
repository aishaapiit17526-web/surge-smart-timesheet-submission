import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { SystemRole } from "@/generated/prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export class ForbiddenError extends Error {
  constructor(message = "You don't have permission to view this page.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * The signed-in person's active employee profile (with their department),
 * or null when nobody is signed in or the profile is missing or inactive.
 */
export async function getCurrentEmployee() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;

  return prisma.employeeProfile.findFirst({
    where: { userId: session.user.id, isActive: true },
    include: { department: true },
  });
}

/**
 * Use at the top of a server page or action. Sends signed-out visitors to
 * /sign-in and throws ForbiddenError when their role isn't in `roles`.
 * Call with no roles to allow any signed-in employee.
 */
export async function requireRole(...roles: SystemRole[]) {
  const employee = await getCurrentEmployee();

  if (!employee) {
    // A leftover session cookie (expired session or deactivated profile) gets
    // ?error so proxy.ts doesn't bounce the visitor back to /dashboard.
    const hasSessionCookie = getSessionCookie(await headers()) !== null;
    redirect(hasSessionCookie ? "/sign-in?error=session_expired" : "/sign-in");
  }

  if (roles.length > 0 && !roles.includes(employee.systemRole)) {
    throw new ForbiddenError();
  }

  return employee;
}
