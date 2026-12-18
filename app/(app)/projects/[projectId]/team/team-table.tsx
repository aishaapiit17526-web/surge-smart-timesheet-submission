"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type RefObject,
} from "react";
import {
  CrossIcon,
  InfoIcon,
  LockIcon,
  TickIcon,
} from "@/components/layout/icons";
import { Avatar } from "@/components/ui/avatar";
import { BUTTON_STYLES } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import {
  ASSIGNABLE_PROJECT_ROLES,
  PROJECT_MANAGER_ROLE,
} from "@/lib/config/project-roles";
import { removeMemberAction, setMemberRoleAction } from "./actions";

export interface TeamTableRow {
  employeeId: string;
  fullName: string;
  jobTitle: string;
  /** Null means "Role not set" */
  projectRole: string | null;
  /** "Today", "12 Nov", ... */
  addedLabel: string;
  /** The project's PM: locked, can't be removed or changed */
  isManager: boolean;
}

type Result = { ok: true } | { ok: false; error: string };

const CELL = "border-row-line border-t px-4 py-3 align-middle text-sm";
const HEADING =
  "text-sub px-4 py-3.5 text-left text-xs font-medium whitespace-nowrap";
const SAVED_FOR_MS = 2000;
const NETWORK_ERROR =
  "The change couldn't be saved. Check your connection and try again.";

/**
 * The team table. What each person sees depends on what they may do; the
 * server checks it again on every change:
 * - Department Head: roles as text, and Remove on every row except the PM's
 * - Project manager: a role dropdown on every row except their own
 * - Team member: everything read-only
 */
export function TeamTable({
  projectId,
  projectName,
  members,
  canAddRemove,
  canSetRoles,
}: {
  projectId: string;
  projectName: string;
  members: TeamTableRow[];
  canAddRemove: boolean;
  canSetRoles: boolean;
}) {
  const tableRef = useRef<HTMLTableElement>(null);
  const [removing, setRemoving] = useState<TeamTableRow | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const justRemovedRef = useRef(false);

  function handleRemoved(member: TeamTableRow) {
    justRemovedRef.current = true;
    setAnnouncement(`${member.fullName} was removed from the team.`);
    setRemoving(null);
  }

  // Runs once the dialog has closed
  function handleDialogClosed() {
    setRemoving(null);
    if (justRemovedRef.current) {
      justRemovedRef.current = false;
      // Their row (and its Remove button) is going, so focus the table
      tableRef.current?.focus();
    }
  }

  return (
    <section className="glass min-w-0 rounded-[22px]">
      {/* Scrolls sideways inside the panel when the screen is too narrow */}
      <div className="overflow-x-auto px-2 py-1.5">
        <table
          ref={tableRef}
          tabIndex={-1}
          aria-label="Team members"
          className="w-full min-w-[640px] border-collapse outline-none"
        >
          <thead>
            <tr>
              <th scope="col" className={HEADING}>
                Team member
              </th>
              <th scope="col" className={HEADING}>
                Project role
              </th>
              <th scope="col" className={HEADING}>
                Added
              </th>
              {canAddRemove && (
                <th scope="col" className={HEADING}>
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.employeeId}>
                <td className={`${CELL} text-body`}>
                  <div className="flex items-center gap-3">
                    <Avatar name={member.fullName} />
                    <span className="flex min-w-0 flex-col">
                      <span className="text-ink font-medium">
                        {member.fullName}
                      </span>
                      <span className="text-sub text-xs">
                        {member.jobTitle}
                      </span>
                    </span>
                  </div>
                </td>
                <td className={`${CELL} text-body`}>
                  <RoleCell
                    projectId={projectId}
                    member={member}
                    canSetRoles={canSetRoles}
                  />
                </td>
                <td
                  className={`${CELL} text-sub text-[13px] whitespace-nowrap`}
                >
                  {member.addedLabel}
                </td>
                {canAddRemove && (
                  <td className={`${CELL} text-right`}>
                    {!member.isManager && (
                      <button
                        type="button"
                        onClick={() => setRemoving(member)}
                        aria-label={`Remove ${member.fullName} from the project`}
                        className="focus-ring text-sub hover:text-ink inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-[13px]"
                      >
                        <CrossIcon />
                        Remove
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canAddRemove && (
        <RemoveMemberDialog
          projectId={projectId}
          projectName={projectName}
          member={removing}
          onClose={handleDialogClosed}
          onRemoved={handleRemoved}
        />
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </section>
  );
}

function RoleCell({
  projectId,
  member,
  canSetRoles,
}: {
  projectId: string;
  member: TeamTableRow;
  canSetRoles: boolean;
}) {
  // The PM's own row is always locked
  if (member.isManager) {
    return (
      <span className="text-body inline-flex items-center gap-1.5">
        <LockIcon />
        {PROJECT_MANAGER_ROLE}
      </span>
    );
  }

  if (canSetRoles) return <RoleSelect projectId={projectId} member={member} />;

  if (member.projectRole) return <span>{member.projectRole}</span>;

  // Never colour alone: the icon and the words say it too
  return (
    <span className="text-danger inline-flex items-center gap-1.5 text-[13px] font-medium">
      <InfoIcon size={14} />
      Role not set
    </span>
  );
}

/**
 * The PM's role dropdown. A change is saved straight away; "Saved" shows
 * for 2 seconds, and if saving fails the previous role comes back with a
 * message. Both are announced to screen readers.
 */
function RoleSelect({
  projectId,
  member,
}: {
  projectId: string;
  member: TeamTableRow;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const [value, setValue] = useState(member.projectRole ?? "");
  // When the last save finished, to show "Saved" for a moment
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  // The last role the server confirmed, to go back to if a save fails
  const confirmedRef = useRef(member.projectRole ?? "");
  // Only the newest change updates the message (changes are sent in order)
  const latestRef = useRef(0);

  useEffect(() => {
    if (savedAt === null) return;
    const timer = setTimeout(() => setSavedAt(null), SAVED_FOR_MS);
    return () => clearTimeout(timer);
  }, [savedAt]);

  async function handleChange(role: string) {
    const request = ++latestRef.current;
    setValue(role);
    setSavedAt(null);
    setError("");

    let result: Result;
    try {
      result = await setMemberRoleAction(projectId, member.employeeId, role);
    } catch {
      result = { ok: false, error: NETWORK_ERROR };
    }

    if (result.ok) confirmedRef.current = role;
    if (request !== latestRef.current) return;

    if (result.ok) {
      setSavedAt(Date.now());
    } else {
      setValue(confirmedRef.current);
      setError(result.error);
    }
  }

  // A role saved before the list changed still shows
  const options =
    value && !ASSIGNABLE_PROJECT_ROLES.some((role) => role === value)
      ? [value, ...ASSIGNABLE_PROJECT_ROLES]
      : ASSIGNABLE_PROJECT_ROLES;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        <label htmlFor={id} className="sr-only">
          Project role for {member.fullName}
        </label>
        <Select
          id={id}
          value={value}
          invalid={!value}
          aria-describedby={errorId}
          onChange={(event) => void handleChange(event.target.value)}
          // "Choose a role" is grey, like a placeholder
          className={`w-60 flex-none ${value ? "" : "[&_select]:text-sub"}`}
        >
          {!value && (
            <option value="" disabled>
              Choose a role
            </option>
          )}
          {options.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </Select>
        <span
          aria-live="polite"
          className="text-sub inline-flex items-center gap-1 text-[13px] whitespace-nowrap"
        >
          {savedAt !== null && (
            <>
              <TickIcon />
              <span className="sr-only">{member.fullName}&apos;s role: </span>
              Saved
            </>
          )}
        </span>
      </div>
      <p
        id={errorId}
        aria-live="assertive"
        className="text-danger m-0 max-w-60 text-xs leading-[1.45] font-medium empty:hidden"
      >
        {error}
      </p>
    </div>
  );
}

/** "Remove <name> from <project>?", with Cancel focused first */
function RemoveMemberDialog({
  projectId,
  projectName,
  member,
  onClose,
  onRemoved,
}: {
  projectId: string;
  projectName: string;
  /** The person to remove, or null when the dialog is closed */
  member: TeamTableRow | null;
  onClose: () => void;
  onRemoved: (member: TeamTableRow) => void;
}) {
  const titleId = useId();
  const textId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <Modal
      open={member !== null}
      onClose={onClose}
      alert
      labelledBy={titleId}
      describedBy={textId}
      initialFocus={cancelRef}
      className="w-[440px]"
    >
      {member && (
        <RemoveMemberQuestion
          key={member.employeeId}
          projectId={projectId}
          projectName={projectName}
          member={member}
          titleId={titleId}
          textId={textId}
          cancelRef={cancelRef}
          onCancel={onClose}
          onRemoved={onRemoved}
        />
      )}
    </Modal>
  );
}

function RemoveMemberQuestion({
  projectId,
  projectName,
  member,
  titleId,
  textId,
  cancelRef,
  onCancel,
  onRemoved,
}: {
  projectId: string;
  projectName: string;
  member: TeamTableRow;
  titleId: string;
  textId: string;
  cancelRef: RefObject<HTMLButtonElement | null>;
  onCancel: () => void;
  onRemoved: (member: TeamTableRow) => void;
}) {
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  function remove() {
    startTransition(async () => {
      let result: Result;
      try {
        result = await removeMemberAction(projectId, member.employeeId);
      } catch {
        result = { ok: false, error: NETWORK_ERROR };
      }
      if (result.ok) onRemoved(member);
      else setError(result.error);
    });
  }

  return (
    <div className="flex flex-col gap-4 p-6">
      <h2
        id={titleId}
        className="font-heading text-ink m-0 text-[22px] leading-tight font-semibold"
      >
        Remove {member.fullName} from {projectName}?
      </h2>
      <p id={textId} className="text-body m-0 text-sm leading-[1.45]">
        Their logged hours are kept, but they won&apos;t be able to log new time
        to this project.
      </p>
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
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          className={BUTTON_STYLES.secondary}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={pending}
          className={BUTTON_STYLES.danger}
        >
          <CrossIcon />
          {pending ? "Removing…" : "Remove"}
        </button>
      </div>
    </div>
  );
}
