import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

// Handles every Better Auth request under /api/auth/*, including the
// Microsoft callback at /api/auth/callback/microsoft.
export const { GET, POST } = toNextJsHandler(auth);
