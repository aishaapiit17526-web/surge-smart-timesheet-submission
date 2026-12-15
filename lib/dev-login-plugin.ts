import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { prisma } from "@/lib/prisma";

type DevSignInBody = { email: string };

// Checks the request body is { email: "<text>" } and lowercases the email.
// Written against the small "Standard Schema" interface Better Auth accepts,
// so no extra validation library is needed.
const devSignInBody = {
  "~standard": {
    version: 1 as const,
    vendor: "surge-dev-login",
    validate(value: unknown) {
      const email =
        typeof value === "object" && value !== null && "email" in value
          ? value.email
          : undefined;
      if (typeof email === "string" && email.trim() !== "") {
        return { value: { email: email.trim().toLowerCase() } };
      }
      return { issues: [{ message: "An email is required." }] };
    },
    types: undefined as
      { input: DevSignInBody; output: DevSignInBody } | undefined,
  },
};

/**
 * DEVELOPMENT ONLY. A Better Auth plugin adding auth.api.devSignIn, which
 * signs in as a seeded employee without Microsoft. It uses Better Auth's own
 * user and session functions, so no schema change is needed.
 *
 * - lib/auth.ts only registers it when isDevLoginEnabled() is true.
 * - SERVER_ONLY keeps it off the /api/auth HTTP routes: it can only be called
 *   from server code (the /dev/sign-in server action).
 */
export function devLogin() {
  return {
    id: "dev-login",
    endpoints: {
      devSignIn: createAuthEndpoint(
        "/dev/sign-in",
        {
          method: "POST",
          body: devSignInBody,
          metadata: { SERVER_ONLY: true },
        },
        async (ctx) => {
          if (!isDevLoginEnabled()) {
            throw new APIError("NOT_FOUND");
          }

          const { email } = ctx.body;
          const employee = await prisma.employeeProfile.findUnique({
            where: { email },
            select: { fullName: true, isActive: true, userId: true },
          });
          if (!employee?.isActive) {
            throw new APIError("FORBIDDEN", {
              code: "NOT_ENROLLED",
              message: "No active employee profile exists for this email.",
            });
          }

          const { internalAdapter } = ctx.context;

          // First time: create the user. This runs the same databaseHooks as a
          // Microsoft sign-in, which link the user to the employee profile.
          const existing = await internalAdapter.findUserByEmail(email);
          const user =
            existing?.user ??
            (await internalAdapter.createUser(
              { email, name: employee.fullName, emailVerified: true },
              { method: "dev-login" },
            ));

          // A user created some other way may not be linked yet
          if (employee.userId === null) {
            await prisma.employeeProfile.update({
              where: { email },
              data: { userId: user.id },
            });
          }

          const session = await internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });

          return ctx.json({ userId: user.id });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
