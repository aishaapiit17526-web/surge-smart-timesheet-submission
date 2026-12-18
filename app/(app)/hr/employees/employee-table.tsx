import Link from "next/link";
import { ChevronRightIcon } from "@/components/layout/icons";
import { ROLE_LABELS } from "@/lib/employees";
import { getInitials } from "@/lib/initials";
import type { EmployeeListItem } from "@/server/employees";
import { StatusPill } from "./status-pill";

const HEADINGS = [
  "Employee",
  "Emp. no.",
  "Job title",
  "Department",
  "Role",
  "Status",
];

const CELL =
  "border-t border-row-line px-4 py-3 align-middle text-sm whitespace-nowrap";

/**
 * The employees table. The name in each row is a link whose invisible
 * ::after covers the whole row, so a click anywhere opens the employee, and
 * keyboard users still get one link per row.
 */
export function EmployeeTable({
  employees,
  hasFilters,
}: {
  employees: EmployeeListItem[];
  hasFilters: boolean;
}) {
  return (
    <section className="glass rounded-[22px] px-2 py-1.5">
      {employees.length === 0 ? (
        <EmptyState hasFilters={hasFilters} />
      ) : (
        // Scrolls sideways inside the panel when the screen is too narrow
        <div className="overflow-x-auto">
          <table
            aria-label="Employees"
            className="w-full min-w-[820px] border-collapse"
          >
            <thead>
              <tr>
                {HEADINGS.map((heading) => (
                  <th
                    key={heading}
                    scope="col"
                    className="text-sub px-4 py-3.5 text-left text-xs font-medium whitespace-nowrap"
                  >
                    {heading}
                  </th>
                ))}
                <th scope="col" className="w-6 px-4 py-3.5">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => (
                <EmployeeRow key={employee.id} employee={employee} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EmployeeRow({ employee }: { employee: EmployeeListItem }) {
  const deactivated = employee.status === "deactivated";
  // Deactivated people's rows are greyed out
  const text = deactivated ? "text-sub" : "text-body";

  return (
    <tr className="hover:bg-nav-hover relative transition-colors">
      <td className={`${CELL} ${text}`}>
        <Link
          href={`/hr/employees/${employee.id}`}
          className="focus-visible:after:outline-focus flex items-center gap-3 text-inherit no-underline after:absolute after:inset-0 after:rounded-[12px] after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
        >
          <span
            aria-hidden="true"
            className="bg-chip text-body flex size-[34px] flex-none items-center justify-center rounded-full text-xs font-medium"
          >
            {getInitials(employee.fullName)}
          </span>
          <span className="flex min-w-0 flex-col">
            <span
              className={`font-medium ${deactivated ? "text-sub" : "text-ink"}`}
            >
              {employee.fullName}
            </span>
            <span className="text-sub text-xs">{employee.email}</span>
          </span>
        </Link>
      </td>
      <td className={`${CELL} ${text} tabular-nums`}>{employee.employeeNo}</td>
      <td className={`${CELL} ${text}`}>{employee.jobTitle}</td>
      <td className={`${CELL} ${text}`}>{employee.department}</td>
      <td className={`${CELL} ${text}`}>{ROLE_LABELS[employee.systemRole]}</td>
      <td className={`${CELL} ${text}`}>
        <StatusPill status={employee.status} />
      </td>
      <td className={`${CELL} text-sub w-6`}>
        <ChevronRightIcon />
      </td>
    </tr>
  );
}

function EmptyState({ hasFilters }: { hasFilters: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-12 text-center">
      <p className="text-ink m-0 text-[15px] font-medium">
        {hasFilters ? "No employees match these filters" : "No employees yet"}
      </p>
      {hasFilters && (
        <Link
          href="/hr/employees"
          className="focus-ring text-link inline-flex min-h-11 items-center rounded px-2 text-sm font-medium underline underline-offset-2"
        >
          Clear filters
        </Link>
      )}
    </div>
  );
}
