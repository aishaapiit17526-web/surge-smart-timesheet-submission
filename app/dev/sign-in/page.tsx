import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppBackground } from "@/components/layout/app-background";
import type { SystemRole } from "@/generated/prisma/enums";
import { isDevLoginEnabled } from "@/lib/dev-login";
import { prisma } from "@/lib/prisma";
import { signInAsEmployee } from "./actions";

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
      <main className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-5 py-12">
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
    },
  });

  if (employees.length === 0) {
    return (
      <p className="text-body m-0">
        No active employees yet. Run <code>npx prisma db seed</code> first.
      </p>
    );
  }

  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {employees.map((employee) => (
        <li
          key={employee.id}
          className="glass flex flex-wrap items-center justify-between gap-4 rounded-[22px] px-6 py-4"
        >
          <div className="flex min-w-0 flex-col">
            <span className="text-ink font-medium">{employee.fullName}</span>
            <span className="text-sub text-sm">
              {employee.jobTitle} · {employee.department.name} ·{" "}
              {ROLE_LABELS[employee.systemRole]} · {employee.employeeNo}
            </span>
          </div>
          <form action={signInAsEmployee}>
            <input type="hidden" name="employeeId" value={employee.id} />
            <button
              type="submit"
              className="focus-ring lift bg-brand-strong inline-flex h-11 items-center rounded-full px-5 text-sm font-medium text-white"
            >
              Sign in<span className="sr-only"> as {employee.fullName}</span>
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}
