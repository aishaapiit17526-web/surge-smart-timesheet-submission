"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type RefObject,
} from "react";
import {
  CrossIcon,
  PlusIcon,
  SearchIcon,
  TickIcon,
} from "@/components/layout/icons";
import { Avatar } from "@/components/ui/avatar";
import { BUTTON_STYLES } from "@/components/ui/button";
import { fieldClass } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { formatAddButtonLabel, formatPeopleCount } from "@/lib/project-team";
import type { AddPeopleCandidate } from "@/server/projects";
import { addMembersAction } from "./actions";

type Result = { ok: true } | { ok: false; error: string };

/**
 * The Department Head's "+ Add people" button and its dialog
 * (docs/design/f3-f4-project-teams/3-add-people-dialog). New members join
 * with their role not set; the PM sets it.
 */
export function AddPeople({
  projectId,
  projectName,
  departmentName,
  candidates,
}: {
  projectId: string;
  projectName: string;
  departmentName: string;
  /** Active people in the department who aren't on this team yet */
  candidates: AddPeopleCandidate[];
}) {
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const subtitleId = useId();

  function close() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function handleAdded(count: number) {
    setAnnouncement(`${formatPeopleCount(count)} added to the team.`);
    setOpen(false);
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          setAnnouncement("");
          setOpen(true);
        }}
        className={BUTTON_STYLES.primary}
      >
        <PlusIcon />
        Add people
      </button>

      <Modal
        open={open}
        onClose={close}
        labelledBy={titleId}
        describedBy={subtitleId}
        initialFocus={searchRef}
        className="w-[520px]"
      >
        <AddPeopleForm
          projectId={projectId}
          projectName={projectName}
          departmentName={departmentName}
          candidates={candidates}
          titleId={titleId}
          subtitleId={subtitleId}
          searchRef={searchRef}
          onCancel={close}
          onAdded={handleAdded}
        />
      </Modal>

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

function AddPeopleForm({
  projectId,
  projectName,
  departmentName,
  candidates,
  titleId,
  subtitleId,
  searchRef,
  onCancel,
  onAdded,
}: {
  projectId: string;
  projectName: string;
  departmentName: string;
  candidates: AddPeopleCandidate[];
  titleId: string;
  subtitleId: string;
  searchRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onAdded: (count: number) => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const query = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      query
        ? candidates.filter((person) =>
            person.fullName.toLowerCase().includes(query),
          )
        : candidates,
    [candidates, query],
  );

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function add() {
    const employeeIds = [...selected];
    if (employeeIds.length === 0) return;
    setError("");

    startTransition(async () => {
      let result: Result;
      try {
        result = await addMembersAction(projectId, employeeIds);
      } catch {
        result = {
          ok: false,
          error:
            "These people couldn't be added. Check your connection and try again.",
        };
      }
      if (result.ok) onAdded(employeeIds.length);
      else setError(result.error);
    });
  }

  const count = selected.size;
  // Disabled while nothing is chosen (not busy), or while adding (busy)
  const addButtonClass = pending
    ? BUTTON_STYLES.primary
    : BUTTON_STYLES.primary.replace(
        "disabled:cursor-progress",
        "disabled:cursor-not-allowed",
      );

  return (
    <div className="flex max-h-[calc(100dvh-32px)] flex-col gap-4 p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={titleId}
            className="font-heading text-ink m-0 text-[22px] leading-tight font-semibold"
          >
            Add people to {projectName}
          </h2>
          <p id={subtitleId} className="text-sub m-0 mt-1 text-[13px]">
            Active people in {departmentName} who aren&apos;t on this team yet.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close"
          className="focus-ring bg-chip text-body flex size-11 flex-none items-center justify-center rounded-full"
        >
          <CrossIcon size={17} />
        </button>
      </div>

      <label className="relative min-w-0">
        <span className="sr-only">Search by name</span>
        <span className="text-sub pointer-events-none absolute top-1/2 left-3.5 flex -translate-y-1/2">
          <SearchIcon />
        </span>
        <input
          ref={searchRef}
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name"
          autoComplete="off"
          className={`${fieldClass()} pl-[41px]`}
        />
      </label>

      <fieldset className="m-0 min-h-0 min-w-0 flex-1 overflow-y-auto border-0 p-0">
        <legend className="sr-only">People to add</legend>
        {shown.length === 0 ? (
          <p className="text-sub border-row-line m-0 border-t px-2 py-6 text-center text-sm">
            {candidates.length === 0
              ? `Everyone active in ${departmentName} is already on this team.`
              : `No one matches “${search.trim()}”.`}
          </p>
        ) : (
          shown.map((person) => (
            <PersonOption
              key={person.id}
              person={person}
              checked={selected.has(person.id)}
              onToggle={() => toggle(person.id)}
            />
          ))
        )}
      </fieldset>

      {error && (
        <p
          role="alert"
          className="text-danger m-0 text-[13px] leading-[1.45] font-medium"
        >
          {error}
        </p>
      )}

      <div className="border-row-line flex flex-wrap justify-end gap-2.5 border-t pt-4">
        <button
          type="button"
          onClick={onCancel}
          className={BUTTON_STYLES.secondary}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={add}
          disabled={count === 0 || pending}
          className={addButtonClass}
        >
          {pending ? "Adding…" : formatAddButtonLabel(count)}
        </button>
      </div>
    </div>
  );
}

/** One person: a checkbox, their name and job title, and other projects */
function PersonOption({
  person,
  checked,
  onToggle,
}: {
  person: AddPeopleCandidate;
  checked: boolean;
  onToggle: () => void;
}) {
  const id = useId();

  return (
    <label className="border-row-line relative flex cursor-pointer items-center gap-3 border-t px-2 py-2.5">
      {/* Named after the person; job title and other projects are read
          after it as a description */}
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        aria-labelledby={`${id}-name`}
        aria-describedby={`${id}-details`}
        className="peer sr-only"
      />
      {/* The visible box; the real checkbox above is for keyboards and
          screen readers */}
      <span
        aria-hidden="true"
        className="border-sub peer-checked:border-brand peer-checked:bg-brand peer-focus-visible:outline-focus flex size-5 flex-none items-center justify-center rounded-[6px] border-[1.5px] text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2"
      >
        {checked && <TickIcon size={14} strokeWidth={2.4} />}
      </span>
      <Avatar name={person.fullName} size={32} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span id={`${id}-name`} className="text-ink text-sm font-medium">
          {person.fullName}
        </span>
        <span id={`${id}-details`} className="text-sub text-xs">
          {person.jobTitle}
          {person.otherProjects && (
            <span className="sr-only">, {person.otherProjects}</span>
          )}
        </span>
      </span>
      {person.otherProjects && (
        <span aria-hidden="true" className="text-sub text-right text-xs">
          {person.otherProjects}
        </span>
      )}
    </label>
  );
}
