"use client";

import type { ReactNode } from "react";
import { CalendarIcon } from "@/components/layout/icons";
import {
  formatMinutes,
  type CalendarItem,
  type CellReview,
} from "@/lib/timesheet/calendar-autofill";
import { formatDuration } from "@/lib/timesheet/grid";
import { reviewCell, type ActionResult } from "./actions";

export type ActivityChoice = "include" | "remove" | "notAttended";

const SMALL =
  "focus-ring border-field-border bg-field-bg text-ink min-h-9 rounded-full border px-3 text-xs disabled:opacity-50";

/** What the person can do with an activity; the server checks it again */
export function choicesFor(item: CalendarItem): { choice: ActivityChoice; label: string }[] {
  switch (item.state) {
    case "counted":
      return [
        { choice: "remove", label: "Remove" },
        { choice: "notAttended", label: "Not attended" },
      ];
    case "pending":
      return [
        { choice: "include", label: "I went, add it" },
        { choice: "notAttended", label: "Not attended" },
      ];
    case "allDay":
      return [{ choice: "include", label: "Add as a day" }];
    case "removed":
    case "notAttended":
      return [{ choice: "include", label: "Put it back" }];
    default:
      return [];
  }
}

/** "45 min", or "Removed" and so on when it isn't counted */
export function activityStatus(item: CalendarItem): string {
  switch (item.state) {
    case "counted":
      return item.contestedMinutes > 0 ? "Choose" : formatMinutes(item.countedMinutes);
    case "pending":
    case "allDay":
      return "Not added";
    case "future":
      return "Not over yet";
    case "declined":
      return "Declined";
    case "cancelled":
      return "Cancelled";
    case "removed":
      return "Removed";
    case "notAttended":
      return "Not attended";
    case "private":
      return "Private";
    case "unclassified":
      return "Not marked";
    default:
      return "Not counted";
  }
}

/** Buttons for one activity: remove it, mark it as not attended, put it back */
export function ActivityButtons({
  item,
  disabled,
  onDecide,
}: {
  item: CalendarItem;
  disabled: boolean;
  onDecide: (item: CalendarItem, choice: ActivityChoice) => void;
}) {
  return choicesFor(item).map(({ choice, label }) => (
    <button
      key={choice}
      type="button"
      disabled={disabled}
      onClick={() => onDecide(item, choice)}
      aria-label={`${label}: ${item.title}`}
      className={SMALL}
    >
      {label}
    </button>
  ));
}

/** The calendar activities behind one cell's hours, inside its form */
export function ActivityList({
  items,
  disabled,
  onDecide,
  className,
}: {
  items: CalendarItem[];
  disabled: boolean;
  /** null when the week can't be changed */
  onDecide: ((item: CalendarItem, choice: ActivityChoice) => void) | null;
  className: string;
}): ReactNode {
  if (items.length === 0) return null;
  return (
    <section aria-label="From your calendar" className={className}>
      <p className="text-sub m-0 mb-1 flex items-center gap-1.5 text-xs">
        <CalendarIcon size={14} />
        From your calendar
      </p>
      <ul className="m-0 flex list-none flex-col p-0">
        {items.map((item) => (
          <li key={item.key} className="border-row-line border-t py-2">
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`min-w-0 text-[12.5px] font-medium wrap-break-word ${item.state === "counted" ? "text-ink" : "text-sub"}`}
              >
                {item.title}
              </span>
              <span className="text-ink flex-none text-xs font-semibold">
                {activityStatus(item)}
              </span>
            </div>
            <p className="text-sub m-0 mt-0.5 text-[11.5px]">
              {item.timeLabel}
              {item.scopeName ? ` · ${item.scopeName}` : ""}
              {item.overlapMinutes > 0
                ? ` · ${formatMinutes(item.overlapMinutes)} overlaps other time`
                : ""}
              {item.contestedMinutes > 0
                ? ` · ${formatMinutes(item.contestedMinutes)} overlaps another row`
                : ""}
            </p>
            {onDecide && choicesFor(item).length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <ActivityButtons item={item} disabled={disabled} onDecide={onDecide} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "Use 1 h 30 min" / "Keep 2 h" for hours the calendar changed under */
export function ReviewButtons({
  weekStart,
  review,
  disabled,
  run,
}: {
  weekStart: string;
  review: CellReview;
  disabled: boolean;
  run: (change: () => Promise<ActionResult>) => void;
}) {
  const answer = (choice: "calendar" | "keep") =>
    run(() =>
      reviewCell({
        weekStart,
        date: review.date,
        row: review.row,
        choice,
        calendar: review.calendar,
      }),
    );
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      <button type="button" disabled={disabled} onClick={() => answer("calendar")} className={SMALL}>
        {review.after === 0
          ? "Clear the day"
          : review.manual && review.before === 0
            ? `Add it: ${formatDuration(review.after)}`
            : `Change to ${formatDuration(review.after)}`}
      </button>
      <button type="button" disabled={disabled} onClick={() => answer("keep")} className={SMALL}>
        Keep {formatDuration(review.hours)}
      </button>
    </div>
  );
}
