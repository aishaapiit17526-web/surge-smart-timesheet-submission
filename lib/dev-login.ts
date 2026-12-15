export interface DevLoginEnv {
  NODE_ENV?: string;
  ENABLE_DEV_LOGIN?: string;
}

/**
 * Dev sign-in (/dev/sign-in) lets you sign in as any seeded employee without
 * Microsoft. It is on only when BOTH are true:
 * - the app runs with `npm run dev` (NODE_ENV is "development"; `next build`,
 *   `next start` and Vercel always run with "production")
 * - ENABLE_DEV_LOGIN is exactly "true"
 *
 * Everything dev sign-in uses checks this: lib/auth.ts only registers the
 * plugin when it's true, and the page and server action return 404 otherwise.
 */
export function isDevLoginEnabled(
  env: DevLoginEnv = {
    NODE_ENV: process.env.NODE_ENV,
    ENABLE_DEV_LOGIN: process.env.ENABLE_DEV_LOGIN,
  },
): boolean {
  return env.NODE_ENV === "development" && env.ENABLE_DEV_LOGIN === "true";
}
