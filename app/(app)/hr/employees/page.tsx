import type { Metadata } from "next";
import Link from "next/link";
import { CheckIcon, PlusIcon } from "@/components/layout/icons";
import { PageHeader } from "@/components/layout/page-header";
import { BUTTON_STYLES } from "@/components/ui/button";
import { SystemRole } from "@/generated/prisma/enums";
import { isEmployeeStatus } from "@/lib/employees";
import { requireRole } from "@/lib/permissions";
import {
  getEmployee,
  listDepartments,
  listEmployees,
} from "@/server/employees";
import { EmployeeFilters } from "./employee-filters";
import { EmployeeTable } from "./employee-table";

export const metadata: Metadata = { title: "Employees" };

// HR only. The role is checked on every request (others are sent to
// /dashboard), so this page can't be prerendered or instant.
export const instant = false;

/** The first value of a search param (?a=1&a=2 gives "1"), or "" */
function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export default async function EmployeesPage({
  searchParams,
}: PageProps<"/hr/employees">) {
  await requireRole(SystemRole.HR);
  const params = await searchParams;

  const departments = await listDepartments();
  const search = firstParam(params.q).trim();
  // Unknown values are ignored, so the filters always show what's applied
  const departmentParam = firstParam(params.department);
  const departmentId = departments.some((d) => d.id === departmentParam)
    ? departmentParam
    : "";
  const statusParam = firstParam(params.status);
  const status = isEmployeeStatus(statusParam) ? statusParam : "";

  const [employees, notice] = await Promise.all([
    listEmployees({
      search,
      departmentId: departmentId || undefined,
      status: status || undefined,
    }),
    getNotice(firstParam(params.added), firstParam(params.saved)),
  ]);

  return (
    <>
      <PageHeader
        title="Employees"
        actions={
          <Link href="/hr/employees/new" className={BUTTON_STYLES.primary}>
            <PlusIcon />
            Add employee
          </Link>
        }
      />

      {notice && (
        <p
          role="status"
          className="bg-status-active-bg text-ink m-0 flex items-start gap-3 rounded-[14px] px-4 py-3.5 text-sm leading-normal"
        >
          <span className="text-status-active-text flex">
            <CheckIcon />
          </span>
          {notice}
        </p>
      )}

      <EmployeeFilters
        search={search}
        departmentId={departmentId}
        status={status}
        departments={departments}
        count={employees.length}
      />

      <EmployeeTable
        employees={employees}
        hasFilters={Boolean(search || departmentId || status)}
      />
    </>
  );
}

/** The message after adding (?added=<id>) or editing (?saved=<id>) someone */
async function getNotice(
  addedId: string,
  savedId: string,
): Promise<string | null> {
  const id = addedId || savedId;
  if (!id) return null;

  const employee = await getEmployee(id);
  if (!employee) return null;

  return addedId
    ? `${employee.fullName} (${employee.employeeNo}) was added.`
    : `Changes to ${employee.fullName} were saved.`;
}
