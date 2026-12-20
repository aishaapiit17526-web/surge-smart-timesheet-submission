"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { GridWeek, WeekChip } from "@/lib/timesheet/grid";
import { addDays, dateParts } from "@/lib/timesheet/week";

/** Chip colours for each status */
const CHIP_STYLES: Record<WeekChip, string> = {
  Upcoming: "bg-chip text-sub",
  Draft: "bg-chip text-body",
  "Pending approval": "bg-chip text-body",
  Returned: "bg-danger-bg text-danger",
  Approved: "bg-status-active-bg text-status-active-text",
};

export function WeekChipLabel({ chip }: { chip: WeekChip }) {
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-[11px] whitespace-nowrap ${CHIP_STYLES[chip]}`}
    >
      {chip}
    </span>
  );
}

/** "2026-12-07" -> "7 – 11 Dec 2026", or "28 Dec 2026 – 1 Jan 2027" */
export function weekRangeWithYear(weekStart: string): string {
  const first = dateParts(weekStart);
  const last = dateParts(addDays(weekStart, 4));
  if (first.year !== last.year) {
    return `${first.day} ${first.month} ${first.year} – ${last.day} ${last.month} ${last.year}`;
  }
  return first.month === last.month
    ? `${first.day} – ${last.day} ${last.month} ${last.year}`
    : `${first.day} ${first.month} – ${last.day} ${last.month} ${last.year}`;
}

/** "2026-12-07" -> "7–11 Dec" */
function shortRange(weekStart: string): string {
  const first = dateParts(weekStart);
  const last = dateParts(addDays(weekStart, 4));
  return first.month === last.month
    ? `${first.day}–${last.day} ${last.month}`
    : `${first.day} ${first.month} – ${last.day} ${last.month}`;
}

/** "This week", "Last week", "Next week", "3 weeks ago", "In 2 weeks" */
function relativeWeek(weekStart: string, currentWeekStart: string): string {
  const diff = Math.round(
    (Date.parse(currentWeekStart) - Date.parse(weekStart)) /
      (7 * 24 * 60 * 60 * 1000),
  );
  if (diff === 0) return "This week";
  if (diff === 1) return "Last week";
  if (diff === -1) return "Next week";
  return diff > 0 ? `${diff} weeks ago` : `In ${-diff} weeks`;
}

/**
 * The date bar at the top of My timesheet: ‹ previous week, the week (click
 * it for a list of weeks by month), › next week. Under the dates it says
 * which week it is, e.g. "This week" or "2 weeks ago".
 */
export function WeekPicker({
  weeks,
  currentWeekStart,
  selected,
  onSelect,
}: {
  /** Newest first */
  weeks: GridWeek[];
  currentWeekStart: string;
  selected: string;
  onSelect: (weekStart: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const wrapper = useRef<HTMLDivElement>(null);
  const index = weeks.findIndex((week) => week.weekStart === selected);
  const older = weeks[index + 1];
  const newer = weeks[index - 1];

  // Close the list on a click outside it, or with Escape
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

  // Weeks grouped by month, e.g. "December 2026"
  const months: { month: string; weeks: GridWeek[] }[] = [];
  for (const week of weeks) {
    const { month, year } = dateParts(week.weekStart);
    const label = `${MONTH_NAMES[month] ?? month} ${year}`;
    const group = months.find((item) => item.month === label);
    if (group) group.weeks.push(week);
    else months.push({ month: label, weeks: [week] });
  }

  function pick(weekStart: string) {
    onSelect(weekStart);
    setOpen(false);
  }

  const arrow =
    "focus-ring text-ink grid size-11 place-items-center rounded-full disabled:text-sub disabled:opacity-40";

  return (
    <div ref={wrapper} className="relative">
      <div className="glass flex min-h-[52px] items-center gap-0.5 rounded-full px-1.5 py-1">
        <button
          type="button"
          aria-label="Previous week"
          disabled={!older}
          onClick={() => older && onSelect(older.weekStart)}
          className={arrow}
        >
          <Chevron direction="left" />
        </button>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
          className="focus-ring text-ink flex min-h-11 items-center gap-2 rounded-full px-3"
        >
          <span className="flex flex-col items-center leading-tight">
            <span className="text-base font-medium whitespace-nowrap">
              {weekRangeWithYear(selected)}
            </span>
            <span className="text-sub text-[11px] font-medium">
              {relativeWeek(selected, currentWeekStart)}
            </span>
          </span>
          <svg
            aria-hidden="true"
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="currentColor"
            className={`flex-none transition-transform ${open ? "rotate-180" : ""}`}
          >
            <path d="M5 8h14l-7 9z" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Next week"
          disabled={!newer}
          onClick={() => newer && onSelect(newer.weekStart)}
          className={arrow}
        >
          <Chevron direction="right" />
        </button>
      </div>

      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label="Weeks"
          className="popover-surface motion-safe:animate-popover-in absolute top-[62px] right-0 z-50 max-h-[420px] w-[340px] max-w-[calc(100vw-2rem)] origin-top-right overflow-y-auto rounded-[18px] p-2"
        >
          <p className="text-ink m-0 px-2.5 pt-2 pb-1.5 text-[15px] font-semibold">
            Weeks
          </p>
          {months.map((group) => (
            <div key={group.month} role="group" aria-label={group.month}>
              <p className="text-sub m-0 px-2.5 pt-3 pb-1 text-[10.5px] font-semibold tracking-[0.06em] uppercase">
                {group.month}
              </p>
              {group.weeks.map((week) => {
                const isSelected = week.weekStart === selected;
                return (
                  <button
                    key={week.weekStart}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => pick(week.weekStart)}
                    className={`focus-ring text-ink flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left ${
                      isSelected ? "bg-ink/6" : "hover:bg-ink/4"
                    }`}
                  >
                    <span aria-hidden="true" className="w-4 flex-none font-bold">
                      {isSelected ? "✓" : ""}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">
                        {shortRange(week.weekStart)}
                      </span>
                      <span className="text-sub block text-[11.5px]">
                        {week.weekStart === currentWeekStart
                          ? "This week"
                          : week.sub}
                      </span>
                    </span>
                    <WeekChipLabel chip={week.chip} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const MONTH_NAMES: Record<string, string> = {
  Jan: "January",
  Feb: "February",
  Mar: "March",
  Apr: "April",
  May: "May",
  Jun: "June",
  Jul: "July",
  Aug: "August",
  Sep: "September",
  Oct: "October",
  Nov: "November",
  Dec: "December",
};

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={direction === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}
