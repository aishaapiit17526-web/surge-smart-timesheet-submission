"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { SearchIcon } from "@/components/layout/icons";
import { fieldClass } from "@/components/ui/field";
import { Select } from "@/components/ui/select";

const SEARCH_DELAY_MS = 300;

interface Option {
  value: string;
  label: string;
}

/**
 * Search, Project, Week, Status and Sort for the approvals inbox. They live
 * in the URL (like the Employees filters), so Back works and a filtered list
 * can be shared. Without JavaScript the form still submits as a GET.
 */
export function InboxFilters({
  tab,
  q,
  project,
  week,
  status,
  sort,
  projects,
  weeks,
  statuses,
  total,
}: {
  tab: string;
  q: string;
  project: string;
  week: string;
  status: string;
  sort: string;
  projects: { id: string; name: string }[];
  weeks: Option[];
  statuses: Option[];
  total: number;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [values, setValues] = useState({ project, week, status, sort });
  const [fromUrl, setFromUrl] = useState({ project, week, status, sort });
  if (
    fromUrl.project !== project ||
    fromUrl.week !== week ||
    fromUrl.status !== status ||
    fromUrl.sort !== sort
  ) {
    setFromUrl({ project, week, status, sort });
    setValues({ project, week, status, sort });
  }

  useEffect(() => {
    const field = formRef.current?.elements.namedItem("q");
    if (field instanceof HTMLInputElement && field !== document.activeElement) {
      field.value = q;
    }
  }, [q]);
  useEffect(() => () => clearTimeout(timer.current), []);

  function apply(changed?: Record<string, string>) {
    const form = formRef.current;
    if (!form) return;
    clearTimeout(timer.current);
    const data = new FormData(form);
    for (const [name, value] of Object.entries(changed ?? {})) data.set(name, value);
    const params = new URLSearchParams();
    for (const [name, value] of data) {
      if (typeof value !== "string" || value.trim() === "") continue;
      if (name === "tab" && value === "mine") continue;
      params.set(name, value.trim());
    }
    const query = params.toString();
    startTransition(() => {
      router.replace(query ? `/approvals?${query}` : "/approvals", { scroll: false });
    });
  }

  function pick(name: keyof typeof values, value: string) {
    setValues({ ...values, [name]: value });
    apply({ [name]: value });
  }

  const hasFilters = Boolean(q || project || week || status);

  return (
    <section aria-label="Search and filters" className="glass rounded-[20px] p-3.5">
      <form
        ref={formRef}
        action="/approvals"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          apply();
        }}
        className="flex flex-wrap items-center gap-2.5"
      >
        <input type="hidden" name="tab" value={tab} />
        <label className="relative min-w-0 flex-[1_1_240px]">
          <span className="sr-only">Search employees</span>
          <span className="text-sub pointer-events-none absolute top-1/2 left-3.5 flex -translate-y-1/2">
            <SearchIcon />
          </span>
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder="Search by name or employee number"
            autoComplete="off"
            onInput={() => {
              clearTimeout(timer.current);
              timer.current = setTimeout(() => apply(), SEARCH_DELAY_MS);
            }}
            className={`${fieldClass()} pl-[41px]`}
          />
        </label>
        <label className="min-w-40 flex-[0_1_200px]">
          <span className="sr-only">Project</span>
          <Select
            name="project"
            value={values.project}
            onValueChange={(value) => pick("project", value)}
            options={[
              { value: "", label: "All projects" },
              ...projects.map((p) => ({ value: p.id, label: p.name })),
            ]}
          />
        </label>
        <label className="min-w-40 flex-[0_1_190px]">
          <span className="sr-only">Week</span>
          <Select
            name="week"
            value={values.week}
            onValueChange={(value) => pick("week", value)}
            options={[{ value: "", label: "All weeks" }, ...weeks]}
          />
        </label>
        <label className="min-w-40 flex-[0_1_210px]">
          <span className="sr-only">Status</span>
          <Select
            name="status"
            value={values.status}
            onValueChange={(value) => pick("status", value)}
            options={[{ value: "", label: "All statuses" }, ...statuses]}
          />
        </label>
        <label className="min-w-40 flex-[0_1_190px]">
          <span className="sr-only">Sort by</span>
          <Select
            name="sort"
            value={values.sort}
            onValueChange={(value) => pick("sort", value)}
            options={[
              { value: "oldest", label: "Oldest submitted first" },
              { value: "newest", label: "Newest submitted first" },
              { value: "employee", label: "Employee name" },
              { value: "week", label: "Week, newest first" },
            ]}
          />
        </label>
        <p
          aria-live="polite"
          aria-busy={isPending}
          className="text-sub m-0 px-1.5 text-[13px] whitespace-nowrap"
        >
          {total === 1 ? "1 timesheet" : `${total} timesheets`}
        </p>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              const field = formRef.current?.elements.namedItem("q");
              if (field instanceof HTMLInputElement) field.value = "";
              apply({ q: "", project: "", week: "", status: "" });
            }}
            className="focus-ring text-link inline-flex min-h-11 items-center rounded px-2 text-sm font-medium underline underline-offset-2"
          >
            Clear filters
          </button>
        )}
      </form>
    </section>
  );
}
