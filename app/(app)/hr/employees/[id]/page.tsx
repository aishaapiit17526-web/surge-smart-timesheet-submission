import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { getRoleOptions } from "@/lib/employees";
import { requireRole } from "@/lib/permissions";
import {
  getEmployee,
  getEmployeeHistory,
  listDepartments,
} from "@/server/employees";
import { setEmployeeActiveAction, updateEmployeeAction } from "../actions";
import { EmployeeForm } from "../employee-form";
import { StatusPill } from "../status-pill";
import { DeactivatePanel } from "./deactivate-panel";
import { HistoryPanel } from "./history-panel";

export const metadata: Metadata = { title: "Edit employee" };

// HR only, checked on every request
export const instant = false;

export default async function EditEmployeePage({
  params,
}: PageProps<"/hr/employees/[id]">) {
  const actor = await requireRole(SystemRole.HR);
  const { id } = await params;

  const [employee, departments, history] = await Promise.all([
    getEmployee(id),
    listDepartments(),
    getEmployeeHistory(id),
  ]);
  if (!employee) notFound();

  const isSelf = actor.id === employee.id;

  return (
    <>
      <PageHeader
        title={employee.fullName}
        breadcrumbs={[
          { label: "Employees", href: "/hr/employees" },
          { label: employee.fullName },
        ]}
      />

      <div className="flex flex-wrap items-start gap-4">
        <EmployeeForm
          mode="edit"
          // The id is bound here on the server; the action checks HR again
          action={updateEmployeeAction.bind(null, employee.id)}
          initialValues={{
            fullName: employee.fullName,
            employeeNo: employee.employeeNo,
            email: employee.email,
            jobTitle: employee.jobTitle,
            departmentId: employee.departmentId,
            systemRole: employee.systemRole,
            employmentType: employee.employmentType,
          }}
          departments={departments}
          roleOptions={getRoleOptions(employee.systemRole)}
          linkedEmail={employee.isLinked ? employee.email : null}
          isSelf={isSelf}
          className="min-w-0 flex-[3_1_520px]"
        />

        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
          <section
            aria-labelledby="sign-in-heading"
            className="glass flex flex-col items-start gap-3 rounded-[22px] px-[22px] py-5"
          >
            <h2
              id="sign-in-heading"
              className="font-heading text-ink m-0 text-[17px] font-semibold"
            >
              Sign-in
            </h2>
            <StatusPill status={employee.status} />
          </section>

          <HistoryPanel entries={history} />

          <DeactivatePanel
            name={employee.fullName}
            isActive={employee.isActive}
            isSelf={isSelf}
            action={setEmployeeActiveAction.bind(
              null,
              employee.id,
              !employee.isActive,
            )}
          />
        </div>
      </div>
    </>
  );
}
