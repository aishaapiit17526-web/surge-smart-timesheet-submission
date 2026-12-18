import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { SystemRole } from "@/generated/prisma/enums";
import { getRoleOptions } from "@/lib/employees";
import { requireRole } from "@/lib/permissions";
import { getNextEmployeeNo, listDepartments } from "@/server/employees";
import { createEmployeeAction } from "../actions";
import { EmployeeForm } from "../employee-form";

export const metadata: Metadata = { title: "Add employee" };

// HR only, checked on every request
export const instant = false;

export default async function AddEmployeePage() {
  await requireRole(SystemRole.HR);

  const [departments, nextEmployeeNo] = await Promise.all([
    listDepartments(),
    getNextEmployeeNo(),
  ]);

  return (
    <>
      <PageHeader
        title="Add employee"
        breadcrumbs={[
          { label: "Employees", href: "/hr/employees" },
          { label: "Add employee" },
        ]}
      />

      <EmployeeForm
        mode="add"
        action={createEmployeeAction}
        initialValues={{
          fullName: "",
          employeeNo: nextEmployeeNo ?? "",
          email: "",
          jobTitle: "",
          departmentId: "",
          systemRole: SystemRole.EMPLOYEE,
          employmentType: "FULL_TIME",
        }}
        departments={departments}
        roleOptions={getRoleOptions()}
        className="w-full max-w-[860px]"
      />
    </>
  );
}
