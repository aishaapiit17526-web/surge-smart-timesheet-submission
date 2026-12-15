"use server";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { prisma } from "@/lib/prisma";

/** DEVELOPMENT ONLY: sign in as the chosen seeded employee, then open the dashboard. */
export async function signInAsEmployee(formData: FormData) {
  if (!isDevLoginEnabled()) notFound();

  const employeeId = formData.get("employeeId");
  if (typeof employeeId !== "string" || employeeId === "") notFound();

  const employee = await prisma.employeeProfile.findUnique({
    where: { id: employeeId },
    select: { email: true, isActive: true },
  });
  if (!employee?.isActive) notFound();

  // Creates the session and, through nextCookies(), sets the session cookie
  await auth.api.devSignIn({
    body: { email: employee.email },
    headers: await headers(),
  });

  redirect("/dashboard");
}
