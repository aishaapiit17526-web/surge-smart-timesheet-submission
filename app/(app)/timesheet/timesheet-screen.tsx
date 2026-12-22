"use client";

import {
  startTransition,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { CalendarIcon, PencilIcon, TickIcon } from "@/components/layout/icons";

import { closeToast, setToastButton, showToast } from "@/components/ui/toast";
import { TimesheetAlerts } from "@/components/layout/timesheet-alerts";
import type { JiraTaskSyncResult } from "@/lib/connectors/jira-shared";
import { openQuestions, type CalendarItem, type CalendarWeekView } from "@/lib/timesheet/calendar-autofill";
import { previewCopy } from "@/lib/timesheet/copy-week";
import {
  STANDARD_WEEK_HOURS,
  cellCalendarHours,
  formatCellHours,
  formatDuration,
  gridDayTotals,
  hoursShortOfTarget,
  weekOvertime,
  type GridWeek,
  type TaskOption,
} from "@/lib/timesheet/grid";
import {
  shortDate,
  submitReminderAt,
  weekRangeLabel,
} from "@/lib/timesheet/week";
import {
  addWeekTask,
  copyWeek,
  openWeek as openWeekOnServer,
  recallWeek,
  resubmitTimesheet,
  submitTimesheet,
} from "./actions";
import { CalendarPane } from "./calendar-pane";
import { CalendarSummary } from "./calendar-summary";
import { CopyBar, CopyLastWeekButton, useCopyLastWeek } from "./copy-last-week";
import { EditCommitment } from "./edit-commitment";
import { HoursGrid } from "./hours-grid";
import { SubmitQuestion } from "./submit-question";
import { WeekPicker } from "./week-picker";

/** What just happened to a week, shown in a toast */
interface WeekToast {
  text: string;
  kind: "submitted" | "recalled" | "copied" | "meetings";
  weekStart: string;
}

/**
 * My timesheet: one week at a time as a grid of tasks and days. The date
 * bar at the top moves between weeks. Saving goes through the Server
 * Actions in actions.ts, which then reload `weeks` from the server.
 * Weeks that can still be changed are filled in from the person's calendar;
 * the calendar button opens it beside the grid (below 1200px wide, over it),
 * to see what was counted and correct it.
 */
export function TimesheetScreen({
  currentWeekStart,
  today,
  now,
  weeks,
  taskOptions,
  calendar,
  openWeek,
  jira,
}: {
  currentWeekStart: string;
  today: string;
  now: string;
  /** Newest first: two weeks ahead, this week and the weeks before it */
  weeks: GridWeek[];
  /** Tasks on the person's projects that can be added as rows */
  taskOptions: TaskOption[];
  /** The person's calendar per week, or null if it couldn't be loaded */
  calendar: Record<string, CalendarWeekView> | null;
  /** The week to show first */
  openWeek: string;
  /** How bringing in the person's Jira tasks went */
  jira: JiraTaskSyncResult;
}) {
  const [selected, setSelected] = useState(openWeek);
  const [message, setMessage] = useState("");
  // "Are you sure you want to submit this timesheet?"
  const [asking, setAsking] = useState(false);
  // The toast straight after a change to a week: only while that week shows
  const [toast, setToast] = useState<WeekToast | null>(null);
  const toastId = useRef(0);
  const [submitting, startSubmitting] = useTransition();
  const [recalling, startRecalling] = useTransition();
  const [copying, startCopying] = useTransition();
  const [addingTask, startAddingTask] = useTransition();

  const heading = useRef<HTMLHeadingElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const recallButton = useRef<HTMLButtonElement>(null);
  // The week whose button was used, until focus has moved on from it
  const moveFocusFor = useRef<string | null>(null);

  // The calendar beside the grid, and the activity looked at in it
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [focusedItem, setFocusedItem] = useState<string | null>(null);
  // The commitment whose "Edit commitment" form is open
  const [editing, setEditing] = useState<CalendarItem | null>(null);
  const calendarId = useId();
  const calendarButton = useRef<HTMLButtonElement>(null);

  const week = weeks.find((item) => item.weekStart === selected) ?? weeks[0];
  const dayTotals = gridDayTotals(week.groups);
  const total = dayTotals.reduce((sum, hours) => sum + hours, 0);
  const calendarTotal = week.groups
    .flatMap((group) => group.rows.flatMap((row) => row.cells))
    .reduce((sum, cell) => sum + cellCalendarHours(cell), 0);
  const target = week.targetHours;
  // Only hours above the week's target count as overtime
  const overtime = weekOvertime(dayTotals, target);
  // Only a note: a short week can still be submitted
  const shortBy = hoursShortOfTarget(total, target);

  const shownTaskIds = new Set(
    week.groups.flatMap((group) =>
      group.rows.flatMap((row) => (row.ref?.taskId ? [row.ref.taskId] : [])),
    ),
  );
  const addableTasks = taskOptions.filter((task) => !shownTaskIds.has(task.taskId));

  // "Copy last week": its bar, and the preview in the table while it is open
  const copy = useCopyLastWeek(week, weeks, taskOptions, today);
  const { plan: copyPlan, open: copyOpen, hide: hideCopy, setTicks } = copy;
  const copyBarId = useId();
  const copyButton = useRef<HTMLButtonElement>(null);
  // The week being copied to, unless the person has moved to another one
  const copyingWeek = useRef<string | null>(null);

  // Past weeks with time in them, still not submitted after Friday 18:00.
  // Empty weeks (nothing logged) don't get a reminder.
  const dueWeeks = weeks.filter((item) => {
    if (item.mode !== "edit" || item.weekStart > currentWeekStart) return false;
    if (gridDayTotals(item.groups).every((hours) => hours === 0)) return false;
    const { date, time } = submitReminderAt(item.weekStart);
    return today > date || (today === date && now >= time);
  });

  const canSubmit = week.mode === "edit" || week.mode === "corrections";
  const weekToast = toast?.weekStart === week.weekStart ? toast : null;

  // Submitting and recalling swap the buttons in the header, so once the new
  // ones are there, focus goes to the one that is left
  useEffect(() => {
    if (submitting || recalling || !moveFocusFor.current) return;
    const sameWeek = moveFocusFor.current === week.weekStart;
    moveFocusFor.current = null;
    if (!sameWeek) return;
    const target =
      recallButton.current ??
      submitButton.current ??
      heading.current;
    target?.focus({ preventScroll: true });
  }, [submitting, recalling, week.weekStart]);

  // Leaving the page only hides it, so its state would still be there when
  // the person comes back: the toast, question and copy bar shouldn't be
  useLayoutEffect(
    () => () => {
      setToast(null);
      setAsking(false);
      setTicks(null);
    },
    [setTicks],
  );

  const calendarView = calendar?.[week.weekStart] ?? null;
  const calendarLocked = calendarLockedReason(week);
  const questions =
    calendarView && calendarLocked === null ? openQuestions(calendarView) : 0;
  // The cell of the activity being looked at: "<row id>|<date>"
  const highlight = new Set(
    (calendarView?.items ?? []).flatMap((item) =>
      item.key === focusedItem && item.cellKey ? [item.cellKey] : [],
    ),
  );
  const toCheck = new Set(
    calendarLocked === null ? calendarView?.reviews.map((review) => review.cellKey) : [],
  );

  function selectWeek(weekStart: string) {
    setSelected(weekStart);
    setMessage("");
    setToast(null);
    setFocusedItem(null);
    hideCopy();
    copyingWeek.current = null;
    // Bring that week in step with the calendar; it shows meanwhile
    if (weeks.find((item) => item.weekStart === weekStart)?.mode === "edit") {
      startTransition(async () => {
        await openWeekOnServer(weekStart);
      });
    }
  }

  function editSaved() {
    const { weekStart } = week;
    const title = editing?.title ?? "The commitment";
    setEditing(null);
    // Its hours follow the new details
    startTransition(async () => {
      await openWeekOnServer(weekStart);
      startTransition(() =>
        setToast({ kind: "meetings", text: `${title} is updated.`, weekStart }),
      );
    });
  }

  function closeCalendar() {
    setCalendarOpen(false);
    setFocusedItem(null);
    calendarButton.current?.focus();
  }

  function closeQuestion() {
    setAsking(false);
    submitButton.current?.focus({ preventScroll: true });
  }

  function submit() {
    setAsking(false);
    setMessage("");
    setToast(null);
    moveFocusFor.current = week.weekStart;
    startSubmitting(async () => {
      const result =
        week.mode === "corrections" && week.timesheetId
          ? await resubmitTimesheet(week.timesheetId, week.submissionVersion, "")
          : await submitTimesheet(week.weekStart);
      // In a transition, so it shows together with the reloaded week
      startTransition(() => {
        if (result.ok) {
          setFocusedItem(null);
          setToast({
            kind: "submitted",
            text: "Submitted for approval",
            weekStart: week.weekStart,
          });
        } else setMessage(result.error);
      });
    });
  }

  function recall() {
    const { timesheetId } = week;
    if (!timesheetId || recalling) return;
    setMessage("");
    setToast(null);
    // From the toast, which is closing
    recallButton.current?.focus({ preventScroll: true });
    moveFocusFor.current = week.weekStart;
    startRecalling(async () => {
      const result = await recallWeek(timesheetId, week.submissionVersion);
      startTransition(() => {
        if (result.ok) {
          setToast({
            kind: "recalled",
            text: "Recalled. You can edit it again.",
            weekStart: week.weekStart,
          });
        } else setMessage(result.error);
      });
    });
  }

  function closeCopy() {
    hideCopy();
    copyButton.current?.focus({ preventScroll: true });
  }

  function copyFromEarlierWeek() {
    if (copying) return;
    setMessage("");
    setToast(null);
    copyingWeek.current = week.weekStart;
    startCopying(async () => {
      const result = await copyWeek(copy.input);
      startTransition(() => {
        if (result.ok) {
          if (copyingWeek.current === week.weekStart) closeCopy();
          setToast({
            kind: "copied",
            text: "Copied from last week",
            weekStart: week.weekStart,
          });
        } else setMessage(result.error);
      });
    });
  }

  function addTask(task: TaskOption) {
    setMessage("");
    startAddingTask(async () => {
      const result = await addWeekTask({
        weekStart: week.weekStart,
        taskId: task.taskId,
      });
      if (!result.ok) startTransition(() => setMessage(result.error));
    });
  }

  // The toast shows together with the reloaded week, and goes with it
  const recallFromToast = useEffectEvent(recall);
  const focusAfterToast = useEffectEvent(() => {
    const target =
      recallButton.current ?? submitButton.current ?? heading.current;
    target?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!weekToast) return;
    const id = showToast({
      text: weekToast.text,
      undone: weekToast.kind === "recalled",
      onClose:
        weekToast.kind === "meetings" ? undefined : () => focusAfterToast(),
    });
    toastId.current = id;
    return () => closeToast(id);
  }, [weekToast]);
  const canRecallFromToast = weekToast?.kind === "submitted" && week.canRecall;
  useEffect(() => {
    if (!weekToast) return;
    setToastButton(
      toastId.current,
      canRecallFromToast
        ? { label: "Recall", onClick: () => recallFromToast() }
        : undefined,
    );
  }, [weekToast, canRecallFromToast]);

  return (
    <>
      {/* data-calendar-split also turns the sidebar into icons (app/globals.css) */}
      <div
        data-calendar-split={calendarOpen ? "" : undefined}
        className={
          calendarOpen
            ? "wide:grid wide:grid-cols-[minmax(0,3fr)_minmax(360px,2fr)] wide:items-start gap-5"
            : undefined
        }
      >
        <div className="flex min-w-0 flex-col gap-[22px]">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sub m-0 text-xs">Weekly timesheet</p>
              <h1
                ref={heading}
                tabIndex={-1}
                className="font-heading text-ink desktop:text-[36px] m-0 mt-2 text-[30px] leading-[1.15] font-semibold tracking-[-0.02em] outline-none"
              >
                My timesheet
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {canSubmit && (
                <button
                  ref={submitButton}
                  type="button"
                  onClick={() => {
                    if (submitting || copying) return;
                    // Only saved hours are submitted, not a preview
                    hideCopy();
                    setAsking(true);
                  }}
                  disabled={total === 0}
                  // Not `disabled` while submitting: that would lose the focus
                  aria-disabled={submitting || undefined}
                  className="focus-ring bg-brand-strong shadow-button-red inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-[22px] text-sm font-semibold text-white disabled:opacity-60 aria-disabled:opacity-60"
                >
                  {submitting && <Spinner />}
                  {submitting ? "Submitting…" : "Submit timesheet"}
                </button>
              )}
              {week.mode === "readonly" && (
                <span className="text-ink dark:bg-surface inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-[18px] text-sm font-semibold shadow-[inset_0_0_0_1px_#cfcdd2] dark:shadow-[inset_0_0_0_1px_var(--field-border)]">
                  <span className="dark:text-status-active-text text-[#17703d]">
                    <TickIcon size={16} strokeWidth={2.6} />
                  </span>
                  {week.chip === "Approved" ? "Approved" : "Submitted"}
                </span>
              )}
              {week.canRecall && (
                <button
                  ref={recallButton}
                  type="button"
                  onClick={recall}
                  // Not `disabled` while recalling: that would lose the focus
                  aria-disabled={recalling || undefined}
                  aria-busy={recalling || undefined}
                  className="focus-ring text-ink dark:border-field-border inline-grid min-h-12 place-items-center rounded-full border border-[#bdbbc0] px-[18px] text-sm font-semibold"
                >
                  {/* Both texts are in the same grid cell, so the button is
                      always as wide as the longer one */}
                  <span
                    aria-hidden={recalling}
                    className="col-start-1 row-start-1 aria-hidden:invisible"
                  >
                    Recall
                  </span>
                  <span
                    aria-hidden={!recalling}
                    className="col-start-1 row-start-1 inline-flex items-center gap-2 aria-hidden:invisible"
                  >
                    <Spinner />
                    Recalling…
                  </span>
                </button>
              )}
              <WeekPicker
                weeks={weeks}
                currentWeekStart={currentWeekStart}
                selected={week.weekStart}
                onSelect={selectWeek}
              />
              <button
                ref={calendarButton}
                type="button"
                aria-expanded={calendarOpen}
                aria-controls={calendarOpen ? calendarId : undefined}
                aria-label={
                  calendarOpen
                    ? "Close calendar"
                    : questions > 0
                      ? `Open calendar, ${questions} ${questions === 1 ? "thing" : "things"} to check`
                      : "Open calendar"
                }
                title={calendarOpen ? "Close calendar" : "Open calendar beside your timesheet"}
                onClick={() => (calendarOpen ? closeCalendar() : setCalendarOpen(true))}
                className={`focus-ring relative grid size-12 flex-none place-items-center rounded-full border ${
                  calendarOpen
                    ? "bg-ink text-background border-ink"
                    : "border-ink/10 bg-surface/80 text-ink"
                }`}
              >
                <CalendarIcon size={21} />
                {!calendarOpen && questions > 0 && (
                  <span
                    aria-hidden="true"
                    className="bg-badge-bg text-badge-text absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-semibold"
                  >
                    {questions}
                  </span>
                )}
              </button>
            </div>
          </header>

          {/* Approved, sent back and resubmitted timesheets */}
          <TimesheetAlerts />

          <p role="status" className="text-sub m-0 min-h-0 text-sm empty:hidden">
            {message}
          </p>

          {dueWeeks.length > 0 && (
            <section
              aria-label="Reminders"
              className="glass border-brand flex flex-col gap-2 rounded-[18px] border-l-4 px-5 py-3.5"
            >
              {dueWeeks.map((due) => (
                <div key={due.weekStart} className="flex flex-wrap items-center gap-3">
                  <p className="text-ink m-0 min-w-0 flex-1 text-sm">
                    <span className="font-semibold">
                      Your timesheet for {weekRangeLabel(due.weekStart)} isn&apos;t submitted.
                    </span>{" "}
                    <span className="text-body">Please submit it for approval.</span>
                  </p>
                  {due.weekStart !== week.weekStart && (
                    <button
                      type="button"
                      onClick={() => selectWeek(due.weekStart)}
                      className="focus-ring bg-ink text-background h-9 rounded-full px-4 text-sm font-semibold"
                    >
                      Open week
                    </button>
                  )}
                </div>
              ))}
            </section>
          )}

          {/* The week being shown, above its hours */}
          <h2 className="font-heading text-ink m-0 -mb-2 text-[22px] leading-tight font-semibold tracking-[-0.01em]">
            {weekRangeLabel(week.weekStart)}
            {week.weekStart === currentWeekStart && (
              <span className="text-sub ml-2 text-sm font-normal">This week</span>
            )}
          </h2>

          <div className="glass flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[22px] px-5 py-4">
            <p className="m-0">
              <span className="text-ink text-[30px] font-semibold">
                {formatCellHours(total)}
              </span>{" "}
              <span className="text-sub">of {target} hours</span>
            </p>
            <div
              aria-hidden="true"
              className="bg-ink/8 flex h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full"
            >
              <div
                className="bg-ink h-full"
                style={{
                  width: `${total > 0 || target > 0 ? (Math.min(total, target) / Math.max(total, target)) * 100 : 0}%`,
                }}
              />
              {total > target && (
                <div
                  className="bg-brand h-full"
                  style={{
                    width: `${((total - target) / total) * 100}%`,
                  }}
                />
              )}
            </div>
            {calendarTotal > 0 && (
              <p className="text-body m-0 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="text-brand flex">
                    <CalendarIcon size={14} />
                  </span>
                  From calendar {formatCellHours(calendarTotal)} h
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <PencilIcon size={14} />
                  Entered by you {formatCellHours(total - calendarTotal)} h
                </span>
              </p>
            )}
            {overtime > 0 && (
              <span className="bg-danger-bg text-danger rounded-full px-3 py-1 text-xs font-semibold">
                {formatDuration(overtime)} overtime
              </span>
            )}
            {canSubmit && total > 0 && shortBy > 0 && (
              <p className="text-sub m-0 w-full text-sm">
                This week is {formatDuration(shortBy)} short of {target} hours. You can still submit it.
              </p>
            )}
            {target < STANDARD_WEEK_HOURS && (
              <p className="text-sub m-0 w-full text-sm">
                {STANDARD_WEEK_HOURS - target} hours fewer this week:{" "}
                {week.nonWorkingDays
                  .map((d) => `${shortDate(d.date)} ${d.names.join(" · ")}`)
                  .join(", ")}
                . You can still log time on these days.
              </p>
            )}
          </div>

          {calendarView && (
            <CalendarSummary
              key={`calendar-${week.weekStart}`}
              weekStart={week.weekStart}
              view={calendarView}
              canChange={calendarLocked === null}
              reviewOpen={calendarOpen}
              onReview={() => setCalendarOpen(true)}
            />
          )}

          <HoursGrid
            key={week.weekStart}
            week={week}
            groups={copyOpen && copyPlan ? previewCopy(week, copyPlan) : week.groups}
            dayTotals={dayTotals}
            today={today}
            addableTasks={addableTasks}
            jiraNote={jiraNote(jira)}
            calendar={calendarView}
            highlight={highlight}
            toCheck={toCheck}
            copied={
              new Set(
                copyOpen
                  ? copyPlan?.cells.map((cell) => `${cell.rowId}|${cell.date}`)
                  : [],
              )
            }
            copyButton={
              copyPlan && (
                <CopyLastWeekButton
                  button={copyButton}
                  open={copyOpen}
                  barId={copyBarId}
                  onClick={() => {
                    if (copying) return;
                    if (copyOpen) closeCopy();
                    else copy.show();
                  }}
                />
              )
            }
            copyBar={
              copyPlan && (
                <CopyBar
                  id={copyBarId}
                  copy={copy}
                  plan={copyPlan}
                  copying={copying}
                  onCopy={copyFromEarlierWeek}
                  onClose={closeCopy}
                />
              )
            }
            compact={calendarOpen}
            addingTask={addingTask}
            onAddTask={addTask}
            onEditCommitment={calendarLocked === null ? setEditing : null}
            onOpenCalendar={(item) => {
              setCalendarOpen(true);
              setFocusedItem(item?.key ?? null);
            }}
          />

          {week.returnNotes.map((note, index) => (
            <p
              key={index}
              role="note"
              className="border-ink/8 bg-surface/55 text-body m-0 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 rounded-[14px] border px-4 py-3 text-[12.5px]"
            >
              <b className="text-ink font-semibold">Returned by {note.by}</b>
              <span>{note.reason}</span>
            </p>
          ))}
        </div>

        {calendarOpen && (
          <CalendarPane
            key={week.weekStart}
            id={calendarId}
            weekStart={week.weekStart}
            view={calendarView}
            today={today}
            lockedReason={calendarLocked}
            focusedKey={focusedItem}
            onFocus={setFocusedItem}
            onSaved={(text) =>
              setToast({ kind: "meetings", text, weekStart: week.weekStart })
            }
            onClose={closeCalendar}
          />
        )}
      </div>

      {editing && (
        <EditCommitment
          key={editing.id}
          commitmentId={editing.id}
          onClose={() => setEditing(null)}
          onSaved={editSaved}
          onFailed={(text) => {
            setEditing(null);
            setMessage(text);
          }}
        />
      )}

      <SubmitQuestion
        open={asking}
        note={
          week.mode === "edit" && questions > 0
            ? `${questions} calendar ${questions === 1 ? "question is" : "questions are"} still open. Your hours are sent as they are now.`
            : null
        }
        onClose={closeQuestion}
        onConfirm={submit}
      />
    </>
  );
}

/** A turning ring; it stands still for people who asked for less motion */
function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-4 flex-none rounded-full border-2 border-current/25 border-t-current motion-safe:animate-spin"
    />
  );
}

/** Why calendar time on a week can't be changed, or null when it can */
function calendarLockedReason(week: GridWeek): string | null {
  switch (week.mode) {
    case "edit":
      return null;
    case "upcoming":
      return "This week hasn't started yet. Meetings are added once they're over.";
    case "corrections":
      return "This week is in review, so your calendar doesn't change it. Only the days a reviewer sent back can be changed.";
    default:
      return week.chip === "Approved"
        ? "This week is approved, so your calendar doesn't change it."
        : "This week is submitted, so your calendar doesn't change it.";
  }
}

/** A line next to "Hours by activity" only when Jira has a problem, or null */
function jiraNote(jira: JiraTaskSyncResult): string | null {
  switch (jira.status) {
    case "not-connected":
      return "Jira: IT hasn't connected the company Jira yet.";
    case "no-jira-user":
      return "Jira: no Jira user has your work email, so your issues can't be shown.";
    case "reconnect":
      return "Jira: IT needs to connect the company Jira again.";
    case "error":
      return "Jira couldn't be reached just now. Your saved hours are fine.";
    default:
      // Jira isn't set up, or not switched on for this person's projects
      return null;
  }
}
