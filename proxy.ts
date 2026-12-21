import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

// A quick cookie check only, so pages stay fast. The real session is checked
// by app/(app)/layout.tsx, and role-only pages also call requireRole().
export function proxy(request: NextRequest) {
  const hasSessionCookie = getSessionCookie(request) !== null;
  const { pathname, searchParams } = request.nextUrl;

  if (pathname === "/sign-in") {
    // Signed-in visitors skip the sign-in page, unless they were sent back
    // with an error (otherwise a stale cookie would loop them to /dashboard).
    if (hasSessionCookie && !searchParams.has("error")) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
    return NextResponse.next();
  }

  if (!hasSessionCookie) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/sign-in",
    "/dashboard/:path*",
    "/hr/:path*",
    "/department/:path*",
    "/projects/:path*",
    "/it/:path*",
    "/timesheet/:path*",
    "/insights/:path*",
    "/calendar/:path*",
    "/settings/:path*",
    "/profile/:path*",
  ],
};
