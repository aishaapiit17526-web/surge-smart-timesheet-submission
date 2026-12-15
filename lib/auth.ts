import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { devLogin } from "@/lib/dev-login-plugin";
import { prisma } from "@/lib/prisma";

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
          if (!employee?.isActive) {
            // The code makes Better Auth redirect to /sign-in?error=NOT_ENROLLED
            throw new APIError("FORBIDDEN", {
              code: "NOT_ENROLLED",
              message: "No active employee profile exists for this email.",
            });
          }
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
  },
  plugins: [
    // DEVELOPMENT ONLY: never registered unless isDevLoginEnabled() (see lib/dev-login.ts)
    ...(isDevLoginEnabled() ? [devLogin()] : []),
    // Lets server actions set the session cookie. Better Auth wants it last.
    nextCookies(),
  ],
});
