import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { SystemRole } from "@/generated/prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * The Better Auth session for this request, or null when signed out.
 * Wrapped in cache() so the layout and the page share one lookup per request.
 */
export const getSession = cache(async () => {
  return auth.api.getSession({ headers: await headers() });
});

/**
 * The signed-in person's active employee profile (with their department),
 * or null when nobody is signed in or the profile is missing or inactive.
 */
export const getCurrentEmployee = cache(async () => {
  const session = await getSession();
  if (!session) return null;

  return prisma.employeeProfile.findFirst({
    where: { userId: session.user.id, isActive: true },
    include: { department: true },
  });
});

/**
 * Returns the signed-in employee, or redirects:
 * - no session -> /sign-in
 * - signed in, but no active employee profile -> /sign-in?error=not_enrolled
 */
export async function requireEmployee() {
  const session = await getSession();

  if (!session) {
    // A leftover cookie (for example an expired session) gets ?error so
    // proxy.ts doesn't bounce the visitor straight back to /dashboard.
    const hasSessionCookie = getSessionCookie(await headers()) !== null;
    redirect(hasSessionCookie ? "/sign-in?error=session_expired" : "/sign-in");
  }

  const employee = await getCurrentEmployee();
  if (!employee) redirect("/sign-in?error=not_enrolled");

  return employee;
}

/**
 * Use at the top of a role-only server page or action. Signed-out visitors go
 * to /sign-in, and people without one of `roles` go to /dashboard.
 * Call with no roles to allow any signed-in employee.
 */
export async function requireRole(...roles: SystemRole[]) {
  const employee = await requireEmployee();

  if (roles.length > 0 && !roles.includes(employee.systemRole)) {
    redirect("/dashboard");
  }

  return employee;
}
