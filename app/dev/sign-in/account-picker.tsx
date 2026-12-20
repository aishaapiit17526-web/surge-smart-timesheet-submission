"use client";

import { useMemo, useState } from "react";
import { SearchIcon } from "@/components/layout/icons";
import { BUTTON_STYLES } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { signInAsEmployee } from "./actions";

export interface DevAccount {
  id: string;
  employeeNo: string;
  fullName: string;
  jobTitle: string;
  department: string;
  role: string;
  roleLabel: string;
  group: string;
  responsibilities: string[];
}

const GROUPS = [
  "Senior management",
  "Department Heads",
  "Project Managers",
  "Human Resources",
  "System administration",
  "Employees",
];

/**
 * DEVELOPMENT ONLY. Find a demo account fast: search by name or employee
 * number, filter by department or system role, grouped by what each person
 * demonstrates. Signing in still goes through the dev-only server action.
 */
export function AccountPicker({
  accounts,
  roles,
}: {
  accounts: DevAccount[];
  roles: Record<string, string>;
}) {
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("");
  const [role, setRole] = useState("");

  const departments = useMemo(
    () => [...new Set(accounts.map((a) => a.department))].sort(),
    [accounts],
  );
  const q = query.trim().toLowerCase();
  const shown = accounts.filter(
    (a) =>
      (!q ||
        a.fullName.toLowerCase().includes(q) ||
        a.employeeNo.toLowerCase().includes(q)) &&
      (!department || a.department === department) &&
      (!role || a.role === role),
  );
  const hasFilters = Boolean(q || department || role);

  return (
    <>
      <section aria-label="Find an account" className="glass rounded-[20px] p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="relative min-w-0 flex-[1_1_260px]">
            <span className="sr-only">Search by name or employee number</span>
            <span className="text-sub pointer-events-none absolute top-1/2 left-3.5 flex -translate-y-1/2">
              <SearchIcon />
            </span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name or employee number"
              autoComplete="off"
              autoFocus
              className={`${fieldClass()} pl-[41px]`}
            />
          </label>
          <label className="min-w-40 flex-[0_1_210px]">
            <span className="sr-only">Department</span>
            <Select
              value={department}
              onValueChange={setDepartment}
              options={[
                { value: "", label: "All departments" },
                ...departments.map((d) => ({ value: d, label: d })),
              ]}
            />
          </label>
          <label className="min-w-40 flex-[0_1_190px]">
            <span className="sr-only">System role</span>
            <Select
              value={role}
              onValueChange={setRole}
              options={[
                { value: "", label: "All roles" },
                ...Object.entries(roles).map(([value, label]) => ({ value, label })),
              ]}
            />
          </label>
          <p aria-live="polite" className="text-sub m-0 px-1.5 text-[13px] whitespace-nowrap">
            {shown.length} of {accounts.length}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setDepartment("");
                setRole("");
              }}
              className="focus-ring text-link inline-flex min-h-11 items-center rounded px-2 text-sm font-medium underline underline-offset-2"
            >
              Clear filters
            </button>
          )}
        </div>
      </section>

      {shown.length === 0 && (
        <p className="text-body m-0">No accounts match these filters.</p>
      )}

      {GROUPS.map((group) => {
        const people = shown.filter((a) => a.group === group);
        if (people.length === 0) return null;
        return (
          <section key={group} aria-labelledby={`group-${group}`} className="flex flex-col gap-3">
            <h2 id={`group-${group}`} className="font-heading text-ink m-0 text-lg font-semibold">
              {group} <span className="text-sub text-sm font-normal">({people.length})</span>
            </h2>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {people.map((person) => (
                <li
                  key={person.id}
                  className="glass flex flex-wrap items-center justify-between gap-4 rounded-[22px] px-6 py-4"
                >
                  <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-ink font-medium">{person.fullName}</span>
                      <span className="bg-chip text-body rounded-full px-2 py-0.5 text-xs tabular-nums">
                        {person.employeeNo}
                      </span>
                      <span className="border-sub text-body rounded-full border border-dashed px-2 py-px text-xs">
                        {person.roleLabel}
                      </span>
                    </span>
                    <span className="text-sub text-sm">
                      {person.jobTitle} · {person.department}
                    </span>
                    {person.responsibilities.length > 0 && (
                      <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                        {person.responsibilities.map((item) => (
                          <li key={item} className="bg-chip text-body rounded-full px-2.5 py-0.5 text-xs">
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <form action={signInAsEmployee}>
                    <input type="hidden" name="employeeId" value={person.id} />
                    <button type="submit" className={`${BUTTON_STYLES.primary} lift`}>
                      Sign in<span className="sr-only"> as {person.fullName}</span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
