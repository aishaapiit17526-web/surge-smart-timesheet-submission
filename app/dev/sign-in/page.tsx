import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppBackground } from "@/components/layout/app-background";
import type { SystemRole } from "@/generated/prisma/enums";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { prisma } from "@/lib/prisma";
import { AccountPicker, type DevAccount } from "./account-picker";

export const metadata: Metadata = {
  title: "Dev sign-in",
  robots: { index: false, follow: false },
};

const ROLE_LABELS: Record<SystemRole, string> = {
  EMPLOYEE: "Employee",
  PROJECT_MANAGER: "Project manager",
  DEPARTMENT_HEAD: "Department head",
  HR: "HR",
  IT_ADMIN: "IT admin",
};

/**
 * DEVELOPMENT ONLY: sign in as any seeded employee while Microsoft sign-in
 * isn't available. 404 unless `npm run dev` and ENABLE_DEV_LOGIN=true.
 */
export default function DevSignInPage() {
  if (!isDevLoginEnabled()) notFound();

  return (
    <>
      <AppBackground />
      <main className="mx-auto flex w-full max-w-[1000px] flex-col gap-6 px-5 py-12">
        <header className="flex flex-col gap-2">
          <h1 className="font-heading text-ink m-0 text-[34px] leading-[1.15] font-semibold">
            Dev sign-in
          </h1>
          <p className="text-sub m-0 text-[15px]">
            Development only. Pick a seeded employee to sign in as, without
            Microsoft. This page doesn&apos;t exist unless the app runs with{" "}
            <code>npm run dev</code> and <code>ENABLE_DEV_LOGIN=true</code>.
          </p>
        </header>

        <Suspense fallback={<p className="text-sub m-0">Loading employees…</p>}>
          <EmployeeList />
        </Suspense>
      </main>
    </>
  );
}

async function EmployeeList() {
  const employees = await prisma.employeeProfile.findMany({
    where: { isActive: true },
    orderBy: { employeeNo: "asc" },
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      jobTitle: true,
      systemRole: true,
      department: { select: { name: true } },
      headOf: { select: { name: true } },
      seniorReviewerFor: { select: { department: { select: { name: true } } } },
      managedProjects: { where: { isActive: true }, select: { code: true, name: true } },
      assignments: {
        where: { project: { isActive: true } },
        select: {
          projectRole: true,
          project: { select: { code: true, name: true, managerId: true } },
        },
      },
    },
  });

  if (employees.length === 0) {
    return (
      <p className="text-body m-0">
        No active employees yet. Run <code>npx prisma db seed</code> first
        (and <code>npm run seed:demo -- --apply</code> for the full demo).
      </p>
    );
  }

  // What each person can show in a demo, from records (not job titles)
  const accounts: DevAccount[] = employees.map((e) => {
    const reviews = e.seniorReviewerFor.length;
    const responsibilities = [
      ...(reviews > 0
        ? [`Senior reviewer for ${reviews === 1 ? "1 Department Head" : `${reviews} Department Heads`}`]
        : []),
      ...(e.headOf ? [`Head of ${e.headOf.name}`] : []),
      ...e.managedProjects.map((p) => `PM: ${p.name}`),
      ...e.assignments
        .filter((a) => a.project.managerId !== e.id)
        .map((a) => `${a.project.name}${a.projectRole ? ` (${a.projectRole})` : ""}`),
    ];
    const group =
      reviews > 0
        ? "Senior management"
        : e.headOf
          ? "Department Heads"
          : e.systemRole === "HR"
            ? "Human Resources"
            : e.systemRole === "IT_ADMIN"
              ? "System administration"
              : e.managedProjects.length > 0
                ? "Project Managers"
                : "Employees";
    return {
      id: e.id,
      employeeNo: e.employeeNo,
      fullName: e.fullName,
      jobTitle: e.jobTitle,
      department: e.department.name,
      role: e.systemRole,
      roleLabel: ROLE_LABELS[e.systemRole],
      group,
      responsibilities,
    };
  });

  return <AccountPicker accounts={accounts} roles={ROLE_LABELS} />;
}
