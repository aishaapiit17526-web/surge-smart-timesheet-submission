"use client";

import { useEffect, useEffectEvent, useId, useRef } from "react";
import { PencilIcon } from "@/components/layout/icons";
import { formatLongDate } from "@/lib/calendar/time";
import { formatMinutes, type CalendarItem } from "@/lib/timesheet/calendar-autofill";
import { cellCalendarHours, formatDuration, type GridCell } from "@/lib/timesheet/grid";

/**
 * The small card on a cell's calendar icon: which commitments its hours came
 * from, with a way to change each one's details. Shown while pointing at the
 * icon; a click keeps it open.
 */
export function CellSources({
  id,
  cell,
  items,
  rowTitle,
  groupName,
  alignRight,
  pinned,
  onEdit,
  onOpenCalendar,
  onClose,
}: {
  id: string;
  cell: GridCell;
  /** The person's counted commitments on this cell */
  items: CalendarItem[];
  rowTitle: string;
  groupName: string;
  /** Open towards the left, for the cells near the right edge */
  alignRight: boolean;
  /** Opened with a click, not just by pointing at the icon */
  pinned: boolean;
  /** null when the week can't be changed */
  onEdit: ((item: CalendarItem) => void) | null;
  onOpenCalendar: () => void;
  onClose: (focusIcon: boolean) => void;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onClose);

  useEffect(() => {
    if (pinned) panel.current?.focus();
  }, [pinned]);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") close(true);
    }
    function onPointer(event: PointerEvent) {
      const target = event.target as HTMLElement;
      // The icon opens and closes the card itself
      if (panel.current?.contains(target) || target.closest("[data-cell-source]")) return;
      close(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, []);

  const commitments = new Set(items.map((item) => item.id || item.key)).size;
  const from = `${commitments} ${commitments === 1 ? "commitment" : "commitments"}`;
  const calculated = cellCalendarHours(cell);

  return (
    <div
      id={id}
      ref={panel}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      className={`popover-surface motion-safe:animate-popover-in max-desktop:fixed max-desktop:inset-x-3 max-desktop:bottom-3 desktop:absolute desktop:top-[calc(100%+6px)] desktop:w-[400px] z-50 max-h-[70vh] overflow-y-auto rounded-[18px] px-4 pt-3.5 pb-3 text-left outline-none ${
        alignRight ? "desktop:right-0 origin-top-right" : "desktop:left-0 origin-top-left"
      }`}
    >
      <h3 id={titleId} className="text-ink m-0 text-[15px] font-semibold wrap-break-word">
        {rowTitle} — {formatDuration(cell.hours)}
      </h3>
      <p className="text-sub m-0 mt-0.5 text-xs">
        {groupName} · {formatLongDate(cell.date)}
      </p>

      {items.length > 0 && (
        <ul className="border-row-line m-0 mt-3 flex list-none flex-col border-t p-0">
          {items.map((item) => (
            <li
              key={item.key}
              className="border-row-line flex min-h-11 items-center gap-2.5 border-b py-1 text-[12.5px]"
            >
              <span className="text-sub flex-none tabular-nums">{item.timeLabel}</span>
              <span className="text-ink min-w-0 flex-1 truncate font-medium" title={item.title}>
                {item.title}
              </span>
              <span className="text-ink flex-none font-semibold">
                {formatMinutes(item.countedMinutes)}
              </span>
              {onEdit && item.canEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(item)}
                  aria-label={`Edit details of ${item.title}`}
                  title="Edit details"
                  className="focus-ring text-sub hover:text-ink hover:bg-ink/7 grid size-8 flex-none place-items-center rounded-full"
                >
                  <PencilIcon size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="text-sub m-0 mt-2.5 text-[11.5px]">
        {items.length === 0
          ? "The commitments behind these hours aren't on your calendar any more."
          : cell.calendar?.edited
            ? `Your calendar gives ${formatDuration(cell.calendar.hours)} from ${from}. You changed it to ${formatDuration(cell.hours)}.`
            : calculated === cell.hours
              ? `Automatically calculated from ${from}.`
              : `${formatDuration(calculated)} of this comes from ${from}.`}
        {items.some((item) => item.overlapMinutes > 0) &&
          " Time that overlaps is only counted once."}
      </p>
      <button
        type="button"
        onClick={onOpenCalendar}
        className="focus-ring text-brand-strong mt-1 min-h-8 rounded-md text-[12.5px] font-semibold underline underline-offset-2 dark:text-[#ff6b72]"
      >
        Open calendar
      </button>
    </div>
  );
}
