"use client";
import { useEffect, useId, useRef, useState } from "react";
import { Select } from "@/components/ui/select";
import {
  availableQuickReminders,
  canScheduleReminders,
  customToMinutes,
  describeOffset,
  reminderFireAt,
  type ReminderTarget,
  type ReminderUnit,
} from "@/lib/calendar/reminders";
import { formatShortDateTime } from "@/lib/calendar/time";

const MAX_REMINDERS = 10;

export const UPCOMING_ONLY =
  "Reminders can only be scheduled for upcoming commitments.";

function BellIcon() {
  return (
    <svg
      className="sc-rem-bell"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M12 3a6 6 0 0 0-6 6v3.6L4.3 15.4A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.6L18 12.6V9a6 6 0 0 0-6-6Zm-2.4 15.5a2.5 2.5 0 0 0 4.8 0Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** "+ Add reminder" with a compact choice list and a custom amount. */
function AddReminder({
  target,
  taken,
  onAdd,
}: {
  target: ReminderTarget;
  /** Offsets that must not be offered again (this set and the organizer's). */
  taken: number[];
  onAdd: (minutes: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [amount, setAmount] = useState("1");
  const [unit, setUnit] = useState<ReminderUnit>("hours");
  const addRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const noteId = useId();
  const now = new Date();
  const choices = availableQuickReminders(target, taken, now);

  useEffect(() => {
    if (!open) {
      // Back to "+ Add reminder" once it is rendered again.
      if (restoreFocus.current) addRef.current?.focus();
      restoreFocus.current = false;
      return;
    }
    if (custom) amountRef.current?.focus();
    else menuRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open, custom]);

  const close = () => {
    restoreFocus.current = true;
    setOpen(false);
    setCustom(false);
  };
  const pick = (m: number) => {
    onAdd(m);
    close();
  };

  // Custom: the same checks the server makes, so it can't add a past time.
  const minutes = customToMinutes(Number(amount), unit);
  const fireAt = minutes ? reminderFireAt(target, minutes) : null;
  const problem =
    minutes === null
      ? "Enter 1 minute to 30 days."
      : taken.includes(minutes)
        ? "This reminder is already set."
        : fireAt && fireAt <= now
          ? "That time has already passed."
          : null;

  if (!open) {
    return (
      <button
        ref={addRef}
        type="button"
        className="sc-rem-add"
        aria-haspopup="menu"
        onClick={() => setOpen(true)}
      >
        + Add reminder
      </button>
    );
  }

  return (
    <div
      className="sc-rem-picker"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation(); // close the picker, not the dialog
          close();
        }
      }}
    >
      {custom ? (
        <form
          className="sc-rem-custom"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem && minutes) pick(minutes);
          }}
        >
          <input
            ref={amountRef}
            type="number"
            className="sc-input"
            inputMode="numeric"
            min={1}
            step={1}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-label="Amount"
            aria-describedby={noteId}
            aria-invalid={!!problem}
          />
          <Select
            size="sm"
            value={unit}
            onValueChange={(value) => setUnit(value as ReminderUnit)}
            aria-label="Unit"
            options={[
              { value: "minutes", label: "minutes before" },
              { value: "hours", label: "hours before" },
              { value: "days", label: "days before" },
            ]}
            className="min-w-[130px] flex-1"
          />
          <button
            type="submit"
            className="sc-btn sc-btn-sm sc-btn-primary"
            disabled={!!problem}
          >
            Add
          </button>
          <button type="button" className="sc-btn sc-btn-sm" onClick={close}>
            Cancel
          </button>
          <p id={noteId} className="sc-rem-hint" aria-live="polite">
            {problem ??
              (fireAt ? `Reminds at ${formatShortDateTime(fireAt)}` : "")}
          </p>
        </form>
      ) : (
        <ul
          ref={menuRef}
          className="sc-rem-menu"
          role="menu"
          aria-label="Add a reminder"
          onKeyDown={(e) => {
            const items = [
              ...(menuRef.current?.querySelectorAll<HTMLElement>("button") ??
                []),
            ];
            const i = items.indexOf(document.activeElement as HTMLElement);
            const go = (n: number) => {
              e.preventDefault();
              items[(n + items.length) % items.length]?.focus();
            };
            if (e.key === "ArrowDown") go(i + 1);
            if (e.key === "ArrowUp") go(i - 1);
            if (e.key === "Home") go(0);
            if (e.key === "End") go(items.length - 1);
          }}
        >
          {choices.map((m) => (
            <li key={m} role="none">
              <button type="button" role="menuitem" onClick={() => pick(m)}>
                {describeOffset(m)}
              </button>
            </li>
          ))}
          <li role="none">
            <button
              type="button"
              role="menuitem"
              onClick={() => setCustom(true)}
            >
              Custom…
            </button>
          </li>
          <li role="none">
            <button
              type="button"
              role="menuitem"
              className="sc-rem-cancel"
              onClick={close}
            >
              Cancel
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

/**
 * One reminder set: compact rows (bell, when, delete) and "+ Add reminder".
 * Only choices that are still ahead and not already set are offered, so
 * duplicates and past times can't be picked. The server re-checks both.
 */
export function ReminderEditor({
  heading,
  audience,
  offsets,
  onChange,
  target,
  sent = [],
  exclude = [],
  readOnly = false,
  addBlockedReason,
  busy = false,
}: {
  heading: string;
  /** Who receives these, e.g. "Only you". */
  audience: string;
  offsets: number[];
  onChange: (offsets: number[]) => void;
  /** Null while the draft has no valid date and time. */
  target: ReminderTarget | null;
  /** Offsets already delivered. */
  sent?: number[];
  /** Offsets set elsewhere that this set must not repeat (the organizer's). */
  exclude?: number[];
  readOnly?: boolean;
  /** Shown instead of "+ Add reminder" when adding isn't allowed. */
  addBlockedReason?: string;
  busy?: boolean;
}) {
  const headingId = useId();
  // While a save is in flight, show the change at once; the saved list
  // replaces it when the save finishes (or the old list if it failed).
  const [pending, setPending] = useState<number[] | null>(null);
  const shown = busy && pending ? pending : offsets;
  const change = (next: number[]) => {
    setPending(next);
    onChange(next);
  };
  const now = new Date();
  const upcoming = !!target && canScheduleReminders(target, now);
  const sorted = [...shown].sort((a, b) => b - a);

  let footer: React.ReactNode = null;
  if (!readOnly) {
    if (!target)
      footer = <p className="sc-rem-hint">Set the date and time first.</p>;
    else if (!upcoming) footer = <p className="sc-rem-hint">{UPCOMING_ONLY}</p>;
    else if (addBlockedReason)
      footer = <p className="sc-rem-hint">{addBlockedReason}</p>;
    else if (shown.length >= MAX_REMINDERS)
      footer = <p className="sc-rem-hint">Up to {MAX_REMINDERS} reminders.</p>;
    else
      footer = (
        <AddReminder
          target={target}
          taken={[...shown, ...exclude]}
          onAdd={(m) => change([...shown, m])}
        />
      );
  }

  if (readOnly && sorted.length === 0) return null;

  return (
    <section className="sc-rem" aria-labelledby={headingId} aria-busy={busy}>
      <h3 id={headingId} className="sc-rem-head">
        {heading} <span>{audience}</span>
      </h3>
      {sorted.length > 0 ? (
        <ul className="sc-rem-list">
          {sorted.map((m) => {
            const at = target ? reminderFireAt(target, m) : null;
            const passed = !!at && at <= now;
            return (
              <li key={m}>
                <BellIcon />
                <span className="sc-rem-when">{describeOffset(m)}</span>
                {at && (
                  <span
                    className="sc-rem-time"
                    data-passed={!readOnly && passed && !sent.includes(m)}
                  >
                    {sent.includes(m)
                      ? `Sent ${formatShortDateTime(at)}`
                      : passed
                        ? "Time has passed"
                        : formatShortDateTime(at)}
                  </span>
                )}
                {!readOnly && (
                  <button
                    type="button"
                    className="sc-rem-del"
                    disabled={busy}
                    onClick={() => change(shown.filter((x) => x !== m))}
                    aria-label={`Delete reminder ${describeOffset(m)}`}
                    title="Delete"
                  >
                    ×
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="sc-rem-empty">No reminders.</p>
      )}
      {footer}
    </section>
  );
}
