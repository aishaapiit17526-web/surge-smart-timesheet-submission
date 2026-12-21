"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { CalendarIcon } from "@/components/layout/icons";
import {
  HOUR_STEP,
  MAX_DAY_HOURS,
  checkCell,
  clampHours,
  formatDuration,
  isQuarterHour,
  maxCellHours,
  roundHours,
  type CellNote,
  type GridCell,
  type RowRef,
} from "@/lib/timesheet/grid";
import {
  minutesToHours,
  type CalendarItem,
  type CellReview,
} from "@/lib/timesheet/calendar-autofill";
import type { CommitSuggestion } from "@/lib/connectors/github-shared";
import { decideActivity, getCommitSuggestions, reviewCell, saveCell } from "./actions";
import { ActivityList, ReviewButtons } from "./activity-list";

/**
 * The small form that opens next to a cell when it is clicked: the hours in
 * 15-minute steps and notes on parts of them. With `readOnly` it only shows
 * what was logged. Nothing else on the page changes while it is open.
 */
export function CellEditor({
  weekStart,
  cell,
  activities,
  review,
  rowRef,
  dayLabel,
  taskLabel,
  groupName,
  otherHoursThatDay,
  readOnly,
  footnote,
  alignRight,
  onClose,
}: {
  weekStart: string;
  cell: GridCell;
  /** The person's calendar activities that belong to this cell */
  activities: CalendarItem[];
  /** The calendar changed under the hours the person entered */
  review: CellReview | null;
  rowRef: RowRef | null;
  /** e.g. "Thu 10 Dec" */
  dayLabel: string;
  /** e.g. "EDU-5 · Course list loading spinner" */
  taskLabel: string;
  groupName: string;
  /** Hours in the other rows on the same day */
  otherHoursThatDay: number;
  readOnly: boolean;
  footnote: string;
  /** Open towards the left, for the cells near the right edge */
  alignRight: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const hoursId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const hoursInput = useRef<HTMLInputElement>(null);
  const [hours, setHours] = useState(cell.hours);
  const [hoursText, setHoursText] = useState(String(cell.hours || ""));
  const [notes, setNotes] = useState<CellNote[]>(
    cell.notes.filter((note) => note.hours > 0),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const max = maxCellHours(otherHoursThatDay);
  // The person's GitHub commits for this task and day, offered as notes
  const [commits, setCommits] = useState<CommitSuggestion[] | null>(null);
  const [githubNote, setGithubNote] = useState<string | null>(null);
  const taskId = rowRef?.taskId;

  useEffect(() => {
    if (readOnly || !taskId) return;
    let current = true;
    getCommitSuggestions({ taskId, date: cell.date })
      .then((result) => {
        if (!current) return;
        setCommits(result.status === "ok" ? result.commits : []);
        setGithubNote(
          result.status === "ok" && result.commits.length === 0
            ? "No GitHub commits that mention this task on this day."
            : result.status === "not-connected"
              ? "GitHub can't be read right now. Ask IT to check the company GitHub connection."
              : result.status === "error"
                ? "GitHub couldn't be reached just now."
                : null,
        );
      })
      .catch(() => {
        if (current) setCommits([]);
      });
    return () => {
      current = false;
    };
  }, [readOnly, taskId, cell.date]);

  // Focus the hours when it opens; close with Escape or a click outside
  useEffect(() => {
    if (!readOnly) hoursInput.current?.focus();
    else panel.current?.focus();
  }, [readOnly]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    function onPointer(event: PointerEvent) {
      const target = event.target as HTMLElement;
      // The cell's own button toggles the form itself
      if (panel.current?.contains(target) || target.closest("[data-cell]")) {
        return;
      }
      onClose();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [onClose]);

  function changeHours(next: number) {
    const value = clampHours(next, max);
    setHours(value);
    setHoursText(value ? String(value) : "");
    setError(null);
  }

  function typeHours(text: string) {
    setHoursText(text);
    setError(null);
    const value = text.trim() === "" ? 0 : Number(text);
    setHours(Number.isFinite(value) ? value : NaN);
  }

  const noted = roundHours(notes.reduce((sum, note) => sum + note.hours, 0));
  const unexplained = roundHours(Math.max(0, hours - noted));

  function addNote() {
    const part = unexplained > 0 ? unexplained : HOUR_STEP;
    setNotes([...notes, { hours: part, text: "" }]);
    setError(null);
  }

  function addCommitNote(commit: CommitSuggestion) {
    const part = unexplained > 0 ? unexplained : HOUR_STEP;
    setNotes([...notes, { hours: part, text: commit.message }]);
    setError(null);
  }

  function addActivityNote(item: CalendarItem) {
    const part = Math.min(
      minutesToHours(item.countedMinutes) || HOUR_STEP,
      unexplained > 0 ? unexplained : HOUR_STEP,
    );
    setNotes([...notes, { hours: part, text: item.title }]);
    setError(null);
  }

  /** Changes what the calendar counts here, then closes to show the result */
  function changeCalendar(change: () => ReturnType<typeof decideActivity>) {
    startSaving(async () => {
      const result = await change();
      if (result.ok) onClose();
      else setError(result.error);
    });
  }

  function decide(item: CalendarItem, choice: "include" | "remove" | "notAttended") {
    changeCalendar(() => decideActivity({ weekStart, commitmentId: item.id, choice }));
  }

  // The hours from the calendar, when the person changed them
  const calendarNow = review?.calendar ?? cell.calendar?.hours ?? 0;
  const canRestore =
    !!cell.calendar?.edited && calendarNow > 0 && calendarNow !== cell.hours && !review;
  // Titles to suggest as notes: only what is counted on this very cell
  const titles = [
    ...new Map(
      activities
        .filter((item) => item.state === "counted" && item.id !== "")
        .map((item) => [item.title.trim(), item]),
    ).values(),
  ];

  function changeNote(index: number, next: Partial<CellNote>) {
    setNotes(notes.map((note, i) => (i === index ? { ...note, ...next } : note)));
    setError(null);
  }

  function save(nextHours: number, nextNotes: CellNote[]) {
    if (!rowRef) return;
    // A quick answer in the browser; the server checks everything again
    const problem = checkCell(
      { hours: nextHours, notes: nextNotes },
      otherHoursThatDay,
    );
    if (problem) {
      setError(problem);
      return;
    }
    startSaving(async () => {
      const result = await saveCell({
        weekStart,
        date: cell.date,
        row: rowRef,
        hours: nextHours,
        notes: nextNotes,
      });
      if (result.ok) onClose();
      else setError(result.error);
    });
  }

  // Choices for a note's hours: 15 minutes up to the cell's hours
  const noteChoices: number[] = [];
  for (let h = HOUR_STEP; h <= Math.max(hours, HOUR_STEP) + 1e-9; h += HOUR_STEP) {
    noteChoices.push(roundHours(h));
  }

  const smallButton =
    "focus-ring border-field-border bg-field-bg text-ink min-h-9 rounded-full border px-3 text-xs disabled:opacity-50";

  return (
    <div
      ref={panel}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`popover-surface motion-safe:animate-popover-in max-desktop:fixed max-desktop:inset-x-3 max-desktop:bottom-3 max-desktop:max-h-[80vh] max-desktop:overflow-y-auto desktop:absolute desktop:top-[calc(100%+10px)] desktop:w-[340px] desktop:max-h-[min(640px,80vh)] desktop:overflow-y-auto z-50 rounded-[18px] px-[18px] pt-4 pb-[18px] text-left font-normal outline-none ${
        alignRight ? "desktop:right-0 origin-top-right" : "desktop:left-0 origin-top-left"
      }`}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="focus-ring bg-ink/7 text-ink absolute top-2.5 right-2.5 grid size-8 place-items-center rounded-full text-base leading-none"
      >
        ×
      </button>

      <p className="text-sub m-0 text-[11px] font-semibold tracking-[0.06em] uppercase">
        {dayLabel}
      </p>
      <h3 id={titleId} className="text-ink m-0 mt-1 pr-8 text-base font-semibold">
        {taskLabel}
      </h3>
      <p className="text-sub m-0 mt-0.5 text-xs">{groupName}</p>

      {cell.returned && (
        <p className="bg-danger-bg text-ink m-0 mt-3 rounded-xl px-3 py-2 text-xs">
          <b className="font-semibold">{cell.returned.by}:</b>{" "}
          {cell.returned.reason}
        </p>
      )}

      {readOnly ? (
        <>
          <p className="text-ink m-0 mt-3.5 text-2xl font-semibold">
            {formatDuration(cell.hours)}
          </p>
          <NotesList notes={cell.notes} />
          <ActivityList items={activities} disabled onDecide={null} className="mt-3" />
          <p className="text-sub m-0 mt-3 text-[11.5px]">{footnote}</p>
        </>
      ) : (
        <>
          <label htmlFor={hoursId} className="text-sub mt-3.5 mb-1.5 block text-xs">
            Hours · in 15-minute steps
          </label>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => changeHours((Number.isFinite(hours) ? hours : 0) - HOUR_STEP)}
              aria-label="15 minutes less"
              className="focus-ring border-field-border text-ink size-11 flex-none rounded-xl border text-lg"
            >
              −
            </button>
            <input
              ref={hoursInput}
              id={hoursId}
              inputMode="decimal"
              value={hoursText}
              placeholder="0"
              onChange={(event) => typeHours(event.target.value)}
              onBlur={() => {
                if (Number.isFinite(hours) && hoursText !== "") changeHours(hours);
              }}
              aria-describedby={`${hoursId}-hint`}
              className="focus-ring border-field-border bg-field-bg text-ink h-11 min-w-0 flex-1 rounded-xl border text-center text-base font-semibold"
            />
            <button
              type="button"
              onClick={() => changeHours((Number.isFinite(hours) ? hours : 0) + HOUR_STEP)}
              aria-label="15 minutes more"
              disabled={hours >= max}
              className="focus-ring border-field-border text-ink size-11 flex-none rounded-xl border text-lg disabled:opacity-40"
            >
              +
            </button>
          </div>
          <p id={`${hoursId}-hint`} className="text-body m-0 mt-1.5 min-h-4 text-xs">
            {Number.isFinite(hours) && hours > 0 && isQuarterHour(hours)
              ? `= ${formatDuration(hours)}`
              : ""}
            {/* Only when the day is full: the 12-hour limit is otherwise
                checked when saving, with a message if it's passed */}
            {max <= 0 ? ` This day already has ${MAX_DAY_HOURS} hours.` : ""}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              { add: 0.25, label: "+ 15 min" },
              { add: 0.5, label: "+ 30 min" },
              { add: 1, label: "+ 1 h" },
            ].map(({ add, label }) => (
              <button
                key={label}
                type="button"
                disabled={hours >= max}
                onClick={() => changeHours((Number.isFinite(hours) ? hours : 0) + add)}
                className={smallButton}
              >
                {label}
              </button>
            ))}
          </div>

          {review && rowRef && (
            <div className="bg-danger-bg text-ink mt-3 rounded-xl px-3 py-2.5 text-xs">
              <p className="m-0">
                {review.manual && review.before === 0
                  ? `Your calendar has ${formatDuration(review.calendar)} here too. You entered ${formatDuration(review.hours)}, so nothing was added.`
                  : `The calendar changed from ${formatDuration(review.before)} to ${formatDuration(review.calendar)}. Your ${formatDuration(review.hours)} was kept.`}
              </p>
              <ReviewButtons
                weekStart={weekStart}
                review={review}
                disabled={saving}
                run={changeCalendar}
              />
            </div>
          )}
          <ActivityList
            items={activities}
            disabled={saving}
            onDecide={decide}
            className="mt-3.5"
          />
          {canRestore && rowRef && (
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                changeCalendar(() =>
                  reviewCell({
                    weekStart,
                    date: cell.date,
                    row: rowRef,
                    choice: "restore",
                    calendar: calendarNow,
                  }),
                )
              }
              className={`${smallButton} mt-2`}
            >
              Use the calendar&apos;s {formatDuration(calendarNow)} again
            </button>
          )}

          <p className="text-sub m-0 mt-3.5 mb-1 text-xs">Notes on these hours</p>
          <ul className="m-0 flex list-none flex-col p-0">
            {notes.map((note, index) => (
              <li
                key={index}
                className="border-row-line flex items-center gap-2 border-t py-2"
              >
                <select
                  aria-label={`Hours for note ${index + 1}`}
                  value={note.hours}
                  onChange={(event) =>
                    changeNote(index, { hours: Number(event.target.value) })
                  }
                  className="focus-ring border-field-border bg-field-bg text-ink h-9 w-[84px] flex-none rounded-lg border px-1.5 text-xs"
                >
                  {noteChoices.map((choice) => (
                    <option key={choice} value={choice}>
                      {formatDuration(choice)}
                    </option>
                  ))}
                </select>
                {note.commitmentId && <FromCalendar />}
                <input
                  aria-label={`Note ${index + 1}`}
                  value={note.text}
                  maxLength={500}
                  placeholder="What did you do?"
                  onChange={(event) => changeNote(index, { text: event.target.value })}
                  className="focus-ring border-field-border bg-field-bg text-ink h-9 min-w-0 flex-1 rounded-lg border px-2.5 text-[12.5px]"
                />
                <button
                  type="button"
                  aria-label={`Remove note ${index + 1}`}
                  onClick={() => setNotes(notes.filter((_, i) => i !== index))}
                  className="focus-ring text-sub grid size-9 flex-none place-items-center rounded-full"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={addNote}
            disabled={!(hours > 0)}
            className="focus-ring border-ink/20 text-body mt-2 min-h-11 w-full rounded-xl border border-dashed px-3 text-left text-[12.5px] disabled:opacity-50"
          >
            + Add a note for {notes.length ? "another" : "all or"} part of the hours
          </button>
          {titles.length > 0 && (
            <div className="mt-3">
              <p className="text-sub m-0 mb-1.5 text-xs">From your calendar that day</p>
              <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                {titles.map((item) => {
                  const added = notes.some((note) => note.text.trim() === item.title.trim());
                  return (
                    <li key={item.key} className="max-w-full">
                      <button
                        type="button"
                        disabled={added || !(hours > 0)}
                        onClick={() => addActivityNote(item)}
                        aria-label={
                          added ? `${item.title}, already a note` : `Add ${item.title} as a note`
                        }
                        className={`${smallButton} inline-flex max-w-full items-center gap-1.5`}
                      >
                        <span aria-hidden="true">{added ? "✓" : "+"}</span>
                        <span className="truncate">{item.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="text-sub m-0 mt-1.5 text-[11.5px]">
                A title you add as a note is seen by your reviewers.
              </p>
            </div>
          )}
          {commits && commits.length > 0 && (
            <div className="mt-3">
              <p className="text-sub m-0 mb-1 text-xs">
                From your GitHub commits that day
              </p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {commits.map((commit) => {
                  const added = notes.some((note) => note.text === commit.message);
                  return (
                    <li key={commit.sha}>
                      <button
                        type="button"
                        disabled={added || !(hours > 0)}
                        onClick={() => addCommitNote(commit)}
                        className="focus-ring hover:bg-ink/4 flex min-h-11 w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left disabled:opacity-50"
                      >
                        <span aria-hidden="true" className="text-sub flex-none text-sm">
                          {added ? "✓" : "+"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="text-ink block truncate text-[12.5px]">
                            {commit.message}
                          </span>
                          <span className="text-sub block text-[11px]">
                            {commit.time} · {commit.repo}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {githubNote && (
            <p className="text-sub m-0 mt-2 text-[11.5px]">{githubNote}</p>
          )}
          {notes.length > 0 && unexplained > 0 && (
            <p className="text-sub m-0 mt-1.5 text-[11.5px]">
              {formatDuration(unexplained)} without a note
            </p>
          )}

          {error && (
            <p role="alert" className="text-danger m-0 mt-3 text-xs">
              {error}
            </p>
          )}

          <div className="mt-3.5 flex gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => save(Number.isFinite(hours) ? hours : -1, notes)}
              className="focus-ring bg-ink text-surface min-h-11 flex-1 rounded-full text-[13px] font-semibold disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save change"}
            </button>
            {cell.entryId && (
              <button
                type="button"
                disabled={saving}
                onClick={() => save(0, [])}
                className="focus-ring border-ink/20 text-ink min-h-11 rounded-full border px-[18px] text-[13px] disabled:opacity-60"
              >
                Clear
              </button>
            )}
          </div>
          {footnote && (
            <p className="text-sub m-0 mt-2.5 text-[11.5px]">{footnote}</p>
          )}
        </>
      )}
    </div>
  );
}

function NotesList({ notes }: { notes: CellNote[] }) {
  if (notes.length === 0) {
    return <p className="text-sub m-0 mt-2 text-[12.5px]">No notes.</p>;
  }
  return (
    <ul className="m-0 mt-2 flex list-none flex-col p-0">
      {notes.map((note, index) => (
        <li
          key={index}
          className="border-row-line flex gap-2.5 border-t py-2 text-[12.5px]"
        >
          {note.hours > 0 && (
            <strong className="text-ink min-w-[38px]">
              {formatDuration(note.hours)}
            </strong>
          )}
          {note.commitmentId && <FromCalendar />}
          <span className="text-body">{note.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The calendar sign on a note whose hours came from the calendar */
function FromCalendar() {
  return (
    <span title="From your calendar" className="text-sub flex flex-none items-center">
      <CalendarIcon size={14} />
      <span className="sr-only">From your calendar:</span>
    </span>
  );
}
