"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { SearchIcon } from "@/components/layout/icons";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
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
 * can be bookmarked or shared, and Back works. Without JavaScript the
 * search box still works as a normal search form.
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

  // The dropdowns show the URL's filters, and change at once when picked
  const [departmentValue, setDepartmentValue] = useState(departmentId);
  const [statusValue, setStatusValue] = useState(status);
  const [urlFilters, setUrlFilters] = useState({ departmentId, status });
  if (
    urlFilters.departmentId !== departmentId ||
    urlFilters.status !== status
  ) {
    // The URL changed (a pick, Back, or "Clear filters"): show its filters
    setUrlFilters({ departmentId, status });
    setDepartmentValue(departmentId);
    setStatusValue(status);
  }

  // When the URL changes some other way, the search box shows its search too,
  // unless the person is typing in it
  useEffect(() => {
    const field = formRef.current?.elements.namedItem("q");
    if (field instanceof HTMLInputElement && field !== document.activeElement) {
      field.value = search;
    }
  }, [search]);

  useEffect(() => () => clearTimeout(searchTimer.current), []);

  /** Puts the form's filters in the URL. `changed` is a dropdown just picked. */
  function applyFilters(changed?: Record<string, string>) {
    const form = formRef.current;
    if (!form) return;
    clearTimeout(searchTimer.current);

    const values = new FormData(form);
    for (const [name, value] of Object.entries(changed ?? {})) {
      values.set(name, value);
    }
    const params = new URLSearchParams();
    for (const [name, value] of values) {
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
    searchTimer.current = setTimeout(() => applyFilters(), SEARCH_DELAY_MS);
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
            value={departmentValue}
            onValueChange={(value) => {
              setDepartmentValue(value);
              applyFilters({ department: value });
            }}
            options={[
              { value: "", label: "All departments" },
              ...departments.map((department) => ({
                value: department.id,
                label: department.name,
              })),
            ]}
          />
        </label>

        <label className="min-w-40 flex-[0_1_180px]">
          <span className="sr-only">Status</span>
          <Select
            name="status"
            value={statusValue}
            onValueChange={(value) => {
              setStatusValue(value as EmployeeStatus | "");
              applyFilters({ status: value });
            }}
            options={[
              { value: "", label: "All statuses" },
              ...EMPLOYEE_STATUSES.map((value) => ({
                value,
                label: STATUS_LABELS[value],
              })),
            ]}
          />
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
