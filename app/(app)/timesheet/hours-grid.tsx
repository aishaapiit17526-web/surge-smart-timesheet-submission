"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarIcon, LockIcon, PencilIcon } from "@/components/layout/icons";
import {
  MAX_DAY_HOURS,
  cellCalendarHours,
  formatCellHours,
  formatDuration,
  gridDayTotals,
  isLongDay,
  type GridCell,
  type GridGroup,
  type GridRow,
  type GridWeek,
  type TaskOption,
} from "@/lib/timesheet/grid";
import type { CalendarItem, CalendarWeekView } from "@/lib/timesheet/calendar-autofill";
import { dateParts, weekDates, weekRangeLabel } from "@/lib/timesheet/week";
import { CellEditor } from "./cell-editor";
import { CellSources } from "./cell-sources";
import { WeekChipLabel } from "./week-picker";

const COLUMNS =
  "grid grid-cols-[minmax(96px,0.8fr)_minmax(150px,1.4fr)_repeat(5,minmax(78px,1fr))_64px] gap-2";
/** Narrower while the calendar is beside the grid (1200px and wider): the
    project goes on a line of its own above its rows */
const COMPACT_COLUMNS =
  "grid grid-cols-[minmax(96px,0.8fr)_minmax(150px,1.4fr)_repeat(5,minmax(78px,1fr))_64px] wide:grid-cols-[minmax(130px,1.3fr)_repeat(5,minmax(58px,1fr))_48px] gap-2";

/**
 * Hours by activity: one row per task (and per internal category), one column
 * per weekday. Clicking a cell opens its form right next to it; nothing else
 * on the page changes.
 */
export function HoursGrid({
  week,
  groups,
  dayTotals,
  today,
  addableTasks,
  jiraNote,
  calendar,
  highlight,
  toCheck,
  copied,
  copyButton,
  copyBar,
  compact,
  addingTask,
  onAddTask,
  onEditCommitment,
  onOpenCalendar,
}: {
  week: GridWeek;
  /** The week's groups, with the preview of a copy filled in */
  groups: GridGroup[];
  /** The saved hours per day, without the preview */
  dayTotals: number[];
  today: string;
  /** Tasks that can still be added as a row */
  addableTasks: TaskOption[];
  /** One line about the Jira tasks, or null */
  jiraNote: string | null;
  /** What the calendar says about the week, or null when it can't be read */
  calendar: CalendarWeekView | null;
  /** Cells of the activity looked at in the calendar: "<row id>|<date>" */
  highlight: Set<string>;
  /** Cells whose calendar time changed under the person's own hours */
  toCheck: Set<string>;
  /** Cells the preview fills in: "<row id>|<date>" */
  copied: Set<string>;
  /** "Copy last week" and its bar, or null */
  copyButton: ReactNode;
  copyBar: ReactNode;
  /** The calendar is open beside the grid */
  compact: boolean;
  /** An added task is being saved */
  addingTask: boolean;
  onAddTask: (task: TaskOption) => void;
  /** Opens "Edit commitment"; null when the week can't be changed */
  onEditCommitment: ((item: CalendarItem) => void) | null;
  /** Shows the calendar beside the grid, with this activity in it */
  onOpenCalendar: (item: CalendarItem | null) => void;
}) {
  const columns = compact ? COMPACT_COLUMNS : COLUMNS;
  // "<row id>|<day>" of the cell whose form is open
  const [openCell, setOpenCell] = useState<string | null>(null);
  // The cell whose commitments are shown: pointed at, or kept open by a click
  const [source, setSource] = useState<{ id: string; pinned: boolean } | null>(null);
  const sourceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const sourcesId = useId();
  useEffect(() => () => clearTimeout(sourceTimer.current), []);
  const days = weekDates(week.weekStart);
  const shownTotals = gridDayTotals(groups);
  const weekTotal = shownTotals.reduce((sum, hours) => sum + hours, 0);

  function pointAt(id: string | null) {
    clearTimeout(sourceTimer.current);
    if (source?.pinned || openCell) return;
    // Slow enough to pass over a cell, and to move from the icon to the card
    sourceTimer.current = setTimeout(
      () => setSource(id ? { id, pinned: false } : null),
      id ? 150 : 250,
    );
  }

  function closeSource() {
    clearTimeout(sourceTimer.current);
    setSource(null);
  }

  /** Can this cell's hours be changed now? */
  function canEdit(row: GridRow, cell: GridCell, day: number): boolean {
    if (!row.ref) return false;
    if (week.mode === "edit") {
      if (cell.date > today) return false;
      // A full day (12 h) takes no more time: an empty box can't be opened.
      // A box with hours still can, to change or lower them.
      return cell.hours > 0 || dayTotals[day] < MAX_DAY_HOURS - 1e-9;
    }
    if (week.mode === "corrections") return cell.returned !== null && cell.entryId !== null;
    return false;
  }

  function footnote(row: GridRow, cell: GridCell): string {
    if (!row.ref) return "Logged on the old calendar, so it can't be changed here.";
    if (week.mode === "edit") return "";
    if (week.mode === "corrections") {
      return cell.returned
        ? "Change it, then choose Submit timesheet to send it back."
        : "Only the days a reviewer sent back can be changed.";
    }
    if (week.mode === "upcoming") return "You can log time on a day once it has started.";
    return week.chip === "Approved"
      ? "This week is approved, so it is read only."
      : "This week is submitted, so it is read only.";
  }

  return (
    <section
      aria-labelledby="hours-by-task"
      className="glass rounded-[22px] px-5 pt-[18px] pb-5"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h2 id="hours-by-task" className="text-ink m-0 text-[15px] font-semibold">
          Hours by activity
          <span className="sr-only">, {weekRangeLabel(week.weekStart)}</span>
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {jiraNote && week.mode === "edit" && (
            <p className="text-sub m-0 text-xs">{jiraNote}</p>
          )}
          {copyButton}
          {week.mode === "readonly" ? (
            <ViewOnlyChip approved={week.chip === "Approved"} />
          ) : (
            <WeekChipLabel chip={week.chip} />
          )}
        </div>
      </div>

      {copyBar}

      {/* Scrolls sideways on small screens; the form opens as a sheet there */}
      <div className="max-desktop:overflow-x-auto">
        <div className={compact ? "wide:min-w-[520px] min-w-[780px]" : "min-w-[780px]"}>
          <div
            className={`${columns} border-row-line items-end border-b`}
          >
            <span className={`text-sub pb-2 text-[11px] ${compact ? "wide:hidden" : ""}`}>Project</span>
            <span className="text-sub pb-2 text-[11px]">Activity</span>
            {days.map((date) => {
              const { weekday, day, month } = dateParts(date);
              const off = week.nonWorkingDays.find((d) => d.date === date);
              return (
                <span
                  key={date}
                  aria-current={date === today ? "date" : undefined}
                  title={off ? off.names.join(" · ") : undefined}
                  className="pt-1.5 pb-3 text-center"
                >
                  <span className="text-sub block text-[11px] font-semibold tracking-[0.08em] uppercase">
                    {weekday}
                  </span>
                  <span
                    className={`mx-auto my-0.5 grid h-9 min-w-9 w-fit place-items-center rounded-full px-2 text-[22px] leading-none font-bold ${
                      date === today ? "bg-ink text-background" : "text-ink"
                    }`}
                  >
                    {day}
                  </span>
                  <span className="text-sub block text-[11px]">
                    {date === today ? "Today" : month}
                  </span>
                  {off && (
                    <span className="text-brand block truncate px-1 text-[11px] font-semibold">
                      {off.names.join(" · ")}
                    </span>
                  )}
                </span>
              );
            })}
            <span className="text-ink pb-2 text-center text-[11px] font-semibold">
              Total
            </span>
          </div>

          {groups.length === 0 && (
            <p className="text-sub m-0 py-6 text-center text-sm">
              No time was logged this week.
            </p>
          )}

          {groups.map((group, index) => (
            <div
              key={group.id}
              className={`py-2 ${index > 0 ? "border-row-line border-t" : ""}`}
            >
              {compact && (
                <div className="max-wide:hidden pb-0.5">
                  <GroupName group={group} index={index} />
                </div>
              )}
              {group.rows.map((row, rowIndex) => {
                const total = row.cells.reduce((sum, cell) => sum + cell.hours, 0);
                return (
                  <div key={row.id} className={`${columns} items-center py-1`}>
                    <div className={`min-w-0 ${compact ? "wide:hidden" : ""}`}>
                      {rowIndex === 0 && <GroupName group={group} index={index} />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-ink m-0 text-[13px] font-medium">
                        {row.key && (
                          <span className="border-ink/18 text-body mr-1.5 rounded-md border px-[5px] py-px text-[10.5px] font-semibold">
                            {row.key}
                          </span>
                        )}
                        {row.title}
                      </p>
                      <p className="text-sub m-0 mt-0.5 text-[11px]">{row.sub}</p>
                    </div>

                    {row.cells.map((cell, day) => {
                      const id = `${row.id}|${day}`;
                      const willBeCopied = copied.has(`${row.id}|${cell.date}`);
                      const isOpen = openCell === id && !willBeCopied;
                      const editable = canEdit(row, cell, day);
                      const viewable = editable || cell.hours > 0;
                      const { weekday, day: dayNumber, month } = dateParts(cell.date);
                      const key = `${row.id}|${cell.date}`;
                      const label = `${weekday} ${dayNumber} ${month}`;
                      const hasSources = isFromCalendar(cell) && !willBeCopied;
                      const showsSources = hasSources && source?.id === id && !isOpen;
                      const cellItems = calendar?.items.filter((item) => item.cellKey === key) ?? [];
                      return (
                        <div
                          key={cell.date}
                          className="relative"
                          onPointerEnter={() => {
                            // Back on the card before it closed
                            if (showsSources) clearTimeout(sourceTimer.current);
                          }}
                          onPointerLeave={() => {
                            if (hasSources) pointAt(null);
                          }}
                        >
                          <CellButton
                            cell={cell}
                            open={isOpen}
                            highlighted={highlight.has(key)}
                            toCheck={toCheck.has(key)}
                            willBeCopied={willBeCopied}
                            editable={editable}
                            viewable={viewable}
                            ariaLabel={`${label}, ${row.title}: ${cell.hours ? formatDuration(cell.hours) : "no hours"}${calendarNote(cell)}${cell.calendar?.edited ? ", changed by you" : ""}${toCheck.has(key) ? ", the calendar changed" : ""}${cell.returned ? ", sent back" : ""}${willBeCopied ? ", will be copied" : ""}`}
                            onClick={() => {
                              closeSource();
                              setOpenCell(isOpen ? null : id);
                            }}
                          />
                          {hasSources && (
                            <button
                              type="button"
                              data-cell-source
                              aria-label={`${label}, ${row.title}: where these hours come from`}
                              aria-haspopup="dialog"
                              aria-expanded={showsSources}
                              aria-controls={showsSources ? sourcesId : undefined}
                              onPointerEnter={(event) => {
                                if (event.pointerType === "mouse") pointAt(id);
                              }}
                              onClick={() => {
                                clearTimeout(sourceTimer.current);
                                setOpenCell(null);
                                setSource(showsSources && source.pinned ? null : { id, pinned: true });
                              }}
                              className="focus-ring text-brand hover:bg-brand/12 absolute top-0.5 right-0.5 grid size-6 place-items-center rounded-lg"
                            >
                              <CalendarIcon size={13} />
                            </button>
                          )}
                          {showsSources && (
                            <CellSources
                              id={sourcesId}
                              cell={cell}
                              items={cellItems.filter(
                                (item) =>
                                  item.state === "counted" &&
                                  item.countedMinutes + item.overlapMinutes > 0,
                              )}
                              rowTitle={row.key ? `${row.key} · ${row.title}` : row.title}
                              groupName={group.id === "internal" ? "Internal" : group.name}
                              alignRight={day >= 3}
                              pinned={source.pinned}
                              onEdit={
                                onEditCommitment &&
                                ((item) => {
                                  closeSource();
                                  onEditCommitment(item);
                                })
                              }
                              onOpenCalendar={() => {
                                closeSource();
                                onOpenCalendar(cellItems[0] ?? null);
                              }}
                              onClose={(focusIcon) => {
                                closeSource();
                                if (focusIcon) {
                                  document
                                    .querySelector<HTMLElement>(`[aria-controls="${sourcesId}"]`)
                                    ?.focus();
                                }
                              }}
                            />
                          )}
                          {isOpen && (
                            <CellEditor
                              weekStart={week.weekStart}
                              cell={cell}
                              activities={cellItems}
                              review={
                                calendar?.reviews.find((item) => item.cellKey === key) ?? null
                              }
                              rowRef={row.ref}
                              dayLabel={label}
                              taskLabel={row.key ? `${row.key} · ${row.title}` : row.title}
                              groupName={group.name}
                              otherHoursThatDay={dayTotals[day] - cell.hours}
                              readOnly={!editable}
                              footnote={footnote(row, cell)}
                              alignRight={day >= 3}
                              onClose={() => setOpenCell(null)}
                            />
                          )}
                        </div>
                      );
                    })}

                    {/* The Total column is tinted so it reads apart from the days */}
                    <span className="bg-ink/6 text-ink grid h-[46px] place-items-center rounded-xl text-sm font-bold">
                      {total ? formatCellHours(total) : "–"}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}

          {week.mode === "edit" && addableTasks.length > 0 && (
            <AddTaskRow tasks={addableTasks} adding={addingTask} onAdd={onAddTask} />
          )}

          <div
            className={`${columns} border-row-line mt-2 items-start border-t pt-3`}
          >
            <span className={`text-ink font-semibold ${compact ? "wide:col-span-1" : ""} col-span-2`}>
              Daily total
            </span>
            {shownTotals.map((hours, day) => (
              <span key={days[day]} className="text-center">
                <span className="text-ink block text-[15px] font-semibold">
                  {formatCellHours(hours)}
                </span>
                {/* A neutral note: overtime is only counted for the week */}
                {isLongDay(hours) && (
                  <span className="text-sub block text-[11px] font-medium">
                    Long day
                  </span>
                )}
              </span>
            ))}
            {/* The week's total stands out from the day totals */}
            <span
              aria-label={`Week total: ${formatDuration(weekTotal)}`}
              className="bg-ink text-background grid h-[46px] place-items-center rounded-xl text-[17px] font-bold"
            >
              {formatCellHours(weekTotal)}
            </span>
          </div>
        </div>
      </div>

      <GridLegend groups={groups} toCheck={toCheck.size > 0} />
    </section>
  );
}

/** One colour per project, in the order they are shown */
const DOTS = ["bg-[#2f6fde]", "bg-[#e08a1e]", "bg-[#2b9a66]", "bg-[#8a5cd1]", "bg-[#0f97a8]"];

/** The project a group of rows is for */
function GroupName({ group, index }: { group: GridGroup; index: number }) {
  const internal = group.id === "internal";
  return (
    <p className="text-ink m-0 flex items-baseline gap-2 text-[12.5px] font-semibold">
      <span
        aria-hidden="true"
        className={`size-2 flex-none rounded-full ${internal ? "bg-sub" : DOTS[index % DOTS.length]}`}
      />
      <span className="min-w-0 wrap-break-word">
        {internal ? "Internal" : group.name}
        {internal && <span className="text-sub block text-[11px] font-normal">Not a project</span>}
      </span>
    </p>
  );
}

/** What the signs in the cells mean: only the ones this week has */
function GridLegend({ groups, toCheck }: { groups: GridGroup[]; toCheck: boolean }) {
  const cells = groups.flatMap((group) => group.rows.flatMap((row) => row.cells));
  const signs = [
    cells.some(isFromCalendar) && {
      text: "Filled from your calendar",
      icon: <CalendarIcon size={13} />,
      tone: "text-brand",
    },
    cells.some((cell) => cell.calendar?.edited) && {
      text: "Adjusted by you",
      icon: <PencilIcon size={13} />,
      tone: "text-sub",
    },
    toCheck && { text: "The calendar changed", icon: <b>!</b>, tone: "text-brand" },
    cells.some(hasOwnNote) && {
      text: "Note",
      icon: <span className="bg-body size-1.5 rounded-full" />,
      tone: "",
    },
  ].filter((sign) => sign !== false);
  if (signs.length === 0) return null;
  return (
    <ul className="border-row-line text-sub m-0 mt-4 flex list-none flex-wrap gap-x-5 gap-y-1.5 border-t p-0 pt-3 text-[11.5px]">
      {signs.map((sign) => (
        <li key={sign.text} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`flex ${sign.tone}`}>
            {sign.icon}
          </span>
          {sign.text}
        </li>
      ))}
    </ul>
  );
}

function isFromCalendar(cell: GridCell): boolean {
  return cell.hours > 0 && (cellCalendarHours(cell) > 0 || !!cell.calendar);
}

function hasOwnNote(cell: GridCell): boolean {
  return cell.notes.some((note) => !note.commitmentId);
}

/** ", including 1 h from your calendar", or "" */
function calendarNote(cell: GridCell): string {
  const hours = cellCalendarHours(cell);
  if (hours === 0) return "";
  if (hours === cell.hours) return ", from your calendar";
  return `, including ${formatDuration(hours)} from your calendar`;
}

/** Why nothing in the grid can be changed: black, white in the dark theme */
function ViewOnlyChip({ approved }: { approved: boolean }) {
  return (
    <span className="bg-ink text-surface inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] whitespace-nowrap">
      <LockIcon size={12} />
      {approved ? "View Only · Approved" : "View Only · Pending Approval"}
    </span>
  );
}

function CellButton({
  cell,
  open,
  highlighted,
  toCheck,
  willBeCopied,
  editable,
  viewable,
  ariaLabel,
  onClick,
}: {
  cell: GridCell;
  open: boolean;
  /** The activity looked at in the calendar goes here */
  highlighted: boolean;
  /** The calendar changed under the person's own hours */
  toCheck: boolean;
  /** The preview of a copy fills this cell: not saved yet, so not a button */
  willBeCopied: boolean;
  editable: boolean;
  viewable: boolean;
  ariaLabel: string;
  onClick: () => void;
}) {
  const empty = cell.hours === 0;
  const fromCalendar = isFromCalendar(cell);
  const base = `focus-ring relative h-[46px] w-full rounded-xl text-[15px] font-semibold ${
    highlighted ? "ring-ink ring-2 ring-offset-2 ring-offset-transparent" : ""
  }`;
  // A calendar in the corner when the calendar filled hours in, and a pencil
  // when the person changed them afterwards
  const hoursText = (
    <>
      {formatCellHours(cell.hours)}
      {fromCalendar && willBeCopied && (
        <span aria-hidden="true" className="text-brand absolute top-1.5 right-1.5 flex">
          <CalendarIcon size={13} />
        </span>
      )}
      {fromCalendar && cell.calendar?.edited && (
        <span aria-hidden="true" className="text-sub absolute bottom-1.5 left-1.5 flex">
          <PencilIcon size={11} />
        </span>
      )}
    </>
  );
  const tooltip = fromCalendar
    ? `${formatDuration(cell.hours)}${calendarNote(cell)}${cell.calendar?.edited ? ", changed by you" : ""}`
    : undefined;

  if (willBeCopied) {
    return (
      <span
        role="img"
        aria-label={ariaLabel}
        className={`${base} border-ink bg-ink/4 text-ink grid place-items-center border-[1.5px] border-dashed`}
      >
        {hoursText}
      </span>
    );
  }

  if (!viewable) {
    // Nothing to see and nothing to change, e.g. a future day
    return (
      <span
        aria-label={ariaLabel}
        title={tooltip}
        className={`${base} border-ink/8 text-sub/60 grid place-items-center border border-dashed`}
      >
        {empty ? "" : hoursText}
      </span>
    );
  }

  const look = open
    ? "border-2 border-ink bg-surface text-ink"
    : empty
      ? "border border-dashed border-ink/16 bg-ink/3 text-sub"
      : fromCalendar
        ? "border border-brand/25 bg-brand/7 text-ink"
        : editable || cell.returned
          ? "border border-ink/12 bg-surface/75 text-ink"
          : "border border-ink/8 bg-ink/4 text-ink";

  return (
    <button
      type="button"
      data-cell
      aria-label={ariaLabel}
      aria-expanded={open}
      aria-haspopup="dialog"
      onClick={onClick}
      title={tooltip}
      className={`${base} ${look}`}
    >
      {empty ? "+" : hoursText}
      {toCheck && (
        <span
          aria-hidden="true"
          className="bg-badge-bg text-badge-text absolute -top-1.5 -left-1.5 grid size-[18px] place-items-center rounded-full text-[11px] font-bold"
        >
          !
        </span>
      )}
      {hasOwnNote(cell) && (
        <span
          aria-hidden="true"
          className={`bg-body absolute right-[9px] size-1.5 rounded-full ${fromCalendar ? "bottom-2" : "top-1.5"}`}
        />
      )}
    </button>
  );
}

/** "+ Add activity": a task from one of your projects that isn't a row yet */
function AddTaskRow({
  tasks,
  adding,
  onAdd,
}: {
  tasks: TaskOption[];
  /** The task just picked is being saved */
  adding: boolean;
  onAdd: (task: TaskOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapper} className="relative pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-disabled={adding || undefined}
        onClick={() => {
          if (!adding) setOpen(!open);
        }}
        className="focus-ring border-ink/20 text-body min-h-11 rounded-xl border border-dashed px-3.5 text-[12.5px] aria-disabled:opacity-60"
      >
        + Add activity
      </button>
      {open && (
        <ul className="popover-surface motion-safe:animate-popover-in absolute top-full left-0 z-50 m-0 mt-1.5 max-h-[300px] w-[340px] max-w-[calc(100vw-2rem)] list-none overflow-y-auto rounded-[18px] p-2">
          {tasks.map((task) => (
            <li key={task.taskId}>
              <button
                type="button"
                onClick={() => {
                  onAdd(task);
                  setOpen(false);
                }}
                className="focus-ring text-ink hover:bg-ink/4 flex min-h-11 w-full flex-col justify-center rounded-xl px-2.5 py-1.5 text-left"
              >
                <span className="text-[13px] font-medium">
                  {task.key ? `${task.key} · ` : ""}
                  {task.title}
                </span>
                <span className="text-sub text-[11px]">{task.projectName}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
