import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { devLogin } from "@/lib/dev-login-plugin";
import { prisma } from "@/lib/prisma";

/** Makes Better Auth redirect to /sign-in?error=DEACTIVATED */
function deactivatedError() {
  return new APIError("FORBIDDEN", {
    code: "DEACTIVATED",
    message: "This employee has been deactivated.",
  });
}

export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  socialProviders: {
    microsoft: {
      clientId: process.env.MICROSOFT_CLIENT_ID as string,
      clientSecret: process.env.MICROSOFT_CLIENT_SECRET as string,
      // `||` (not `??`) so an empty value from .env also falls back to "common"
      tenantId: process.env.MICROSOFT_TENANT_ID || "common",
      prompt: "select_account",
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Only people HR has enrolled (an active EmployeeProfile with the
        // same email) may create an account on their first sign-in.
        before: async (user) => {
          const employee = await prisma.employeeProfile.findUnique({
            where: { email: user.email.toLowerCase() },
            select: { isActive: true },
          });
          if (!employee) {
            // The code makes Better Auth redirect to /sign-in?error=NOT_ENROLLED
            throw new APIError("FORBIDDEN", {
              code: "NOT_ENROLLED",
              message: "No employee profile exists for this email.",
            });
          }
          if (!employee.isActive) throw deactivatedError();
        },
        // Runs after the user row is saved: link it to the employee profile.
        after: async (user) => {
          await prisma.employeeProfile.update({
            where: { email: user.email.toLowerCase() },
            data: { userId: user.id },
          });
        },
      },
    },
    session: {
      create: {
        // Someone HR has deactivated can't sign in again. (Sessions they
        // already have stop working too: see requireEmployee().)
        before: async (session) => {
          const employee = await prisma.employeeProfile.findUnique({
            where: { userId: session.userId },
            select: { isActive: true },
          });
          if (employee && !employee.isActive) throw deactivatedError();
        },
      },
    },
  },
  plugins: [
    // DEVELOPMENT ONLY: never registered unless isDevLoginEnabled() (see lib/dev-login.ts)
    ...(isDevLoginEnabled() ? [devLogin()] : []),
    // Lets server actions set the session cookie. Better Auth wants it last.
    nextCookies(),
  ],
});
