import type { ReactNode } from "react";
import { AppBackground } from "@/components/layout/app-background";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { Toaster } from "@/components/ui/toast";
import { canReviewConnectorRequests } from "@/lib/connectors";
import { getNavItems } from "@/lib/navigation";
import { getSession, requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { photoUrl } from "@/lib/profile-photo";
import { unreadCalendarCount } from "@/server/calendar/queries";
import { countPendingConnectorRequests } from "@/server/connectors";
import { approvalNavInfo } from "@/server/timesheet-approvals/queries";

// Who is signed in decides what this layout shows, so there is no useful
// static version to prerender. Navigations into it wait for the server.
export const instant = false;

export default async function AppLayout({ children }: { children: ReactNode }) {
  // Gets the session (auth.api.getSession with the request headers), then the
  // employee profile. No session -> /sign-in; no profile -> /sign-in?error=not_enrolled
  const employee = await requireEmployee();

  // Everyone sees the employee menu; getNavItems adds role-only sections
  // (e.g. "People" for HR) from lib/navigation.ts.
  // Time approvals shows for reviewers (from records), with the number of
  // weeks waiting on them (never throws)
  const approvals = await approvalNavInfo(employee);
  const nav = getNavItems(employee.systemRole, undefined, {
    reviewer: approvals.isReviewer,
  });
  // getSession() is cached, so this reuses the lookup requireEmployee() made.
  // The signed-in account's email, or the profile's work email as a fallback.
  const session = await getSession();
  // Their profile photo (My profile), if they added one
  const photo = await prisma.employeePhoto.findUnique({
    where: { employeeId: employee.id },
    select: { updatedAt: true },
  });
  const profile = {
    name: employee.fullName,
    jobTitle: employee.jobTitle,
    email: session?.user.email ?? employee.email,
    photoUrl: photo ? photoUrl(employee.id, photo.updatedAt) : null,
  };
  // Unread Calendar notifications on the existing Calendar item (never
  // throws), for IT admins the connector requests waiting for them, and for
  // reviewers the timesheets waiting for them (approvalNavInfo, above).
  const [calendar, connectorRequests] = await Promise.all([
    unreadCalendarCount(employee.id),
    canReviewConnectorRequests(employee.systemRole)
      ? countPendingConnectorRequests()
      : 0,
  ]);
  const counts = {
    calendar,
    "connector-requests": connectorRequests,
    approvals: approvals.pending,
  };

  return (
    <>
      <a
        href="#main-content"
        className="focus-ring bg-nav-active-bg text-ink shadow-nav-active sr-only z-50 rounded-full px-5 py-3 font-medium focus:not-sr-only focus:fixed focus:top-4 focus:left-4"
      >
        Skip to content
      </a>

      <AppBackground />

      <div className="desktop:flex-row desktop:items-start flex min-h-dvh flex-col gap-3 p-3">
        <AppSidebar nav={nav} profile={profile} counts={counts} />

        <main
          id="main-content"
          tabIndex={-1}
          className="desktop:px-8 desktop:pt-10 flex min-w-0 flex-1 flex-col gap-[22px] px-3 pt-4 pb-8 outline-none"
        >
          {children}
        </main>
      </div>

      <Toaster />
    </>
  );
}
