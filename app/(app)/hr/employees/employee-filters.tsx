"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition, type FormEvent } from "react";
import { SearchIcon } from "@/components/layout/icons";
import { fieldClass, Select } from "@/components/ui/field";
import {
  EMPLOYEE_STATUSES,
  STATUS_LABELS,
  type EmployeeStatus,
} from "@/lib/employees";

const SEARCH_DELAY_MS = 300;

interface EmployeeFiltersProps {
  search: string;
  departmentId: string;
  status: EmployeeStatus | "";
  departments: { id: string; name: string }[];
  count: number;
}

/**
 * Search box, Department and Status filters, and the number of results.
 * The filters live in the URL (?q=&department=&status=), so a filtered list
 * can be bookmarked or shared, and Back works. Without JavaScript the form
 * still works as a normal search form.
 */
export function EmployeeFilters({
  search,
  departmentId,
  status,
  departments,
  count,
}: EmployeeFiltersProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // When the URL changes some other way (Back, or "Clear filters"), show its
  // filters. A field being used keeps what the person is typing or choosing.
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const values = { q: search, department: departmentId, status };
    for (const [name, value] of Object.entries(values)) {
      const field = form.elements.namedItem(name);
      if (
        (field instanceof HTMLInputElement ||
          field instanceof HTMLSelectElement) &&
        field !== document.activeElement
      ) {
        field.value = value;
      }
    }
  }, [search, departmentId, status]);

  useEffect(() => () => clearTimeout(searchTimer.current), []);

  function applyFilters() {
    const form = formRef.current;
    if (!form) return;
    clearTimeout(searchTimer.current);

    const params = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
      if (typeof value === "string" && value.trim() !== "") {
        params.set(name, value.trim());
      }
    }
    const query = params.toString();
    startTransition(() => {
      router.replace(query ? `/hr/employees?${query}` : "/hr/employees", {
        scroll: false,
      });
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    applyFilters();
  }

  function handleSearchInput() {
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(applyFilters, SEARCH_DELAY_MS);
  }

  return (
    <section
      aria-label="Search and filters"
      className="glass rounded-[20px] p-3.5"
    >
      <form
        ref={formRef}
        action="/hr/employees"
        onSubmit={handleSubmit}
        className="flex flex-wrap items-center gap-2.5"
      >
        <label className="relative min-w-0 flex-[1_1_300px]">
          <span className="sr-only">Search employees</span>
          <span className="text-sub pointer-events-none absolute top-1/2 left-3.5 flex -translate-y-1/2">
            <SearchIcon />
          </span>
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search by name or employee number"
            autoComplete="off"
            onInput={handleSearchInput}
            className={`${fieldClass()} pl-[41px]`}
          />
        </label>

        <label className="min-w-40 flex-[0_1_200px]">
          <span className="sr-only">Department</span>
          <Select
            name="department"
            defaultValue={departmentId}
            onChange={applyFilters}
          >
            <option value="">All departments</option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </Select>
        </label>

        <label className="min-w-40 flex-[0_1_180px]">
          <span className="sr-only">Status</span>
          <Select name="status" defaultValue={status} onChange={applyFilters}>
            <option value="">All statuses</option>
            {EMPLOYEE_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </Select>
        </label>

        {/* Read out when the number of results changes */}
        <p
          aria-live="polite"
          aria-busy={isPending}
          className="text-sub m-0 px-1.5 text-[13px] whitespace-nowrap"
        >
          {count === 1 ? "1 employee" : `${count} employees`}
        </p>
      </form>
    </section>
  );
}
