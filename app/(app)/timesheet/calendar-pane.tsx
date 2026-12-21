"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { CalendarIcon, CrossIcon, TickIcon } from "@/components/layout/icons";
import { KIND_LABEL } from "@/lib/calendar/kinds";
import { COLOMBO_OFFSET_MINUTES } from "@/lib/calendar/time";
import {
  isAddable,
  type CalendarItem,
} from "@/lib/timesheet/calendar-suggestions";
import { formatDuration, roundHours } from "@/lib/timesheet/grid";
import { dateParts, shortDate, weekDates, weekRangeLabel } from "@/lib/timesheet/week";
import { addCalendarTime, removeCalendarTime } from "./actions";
import "./calendar-pane.css";

const CATEGORY_LABEL: Record<CalendarItem["category"], string> = {
  COMPANY: "Company",
  DEPARTMENT: "Department",
  PROJECT: "Project",
  PERSONAL: "Personal",
};

/** Height of an hour in the week grid */
const HOUR_PX = 42;
const MINUTE_PX = HOUR_PX / 60;

/** Total hours of some items, e.g. what "Add" would put on the timesheet */
function hoursOf(items: CalendarItem[]): number {
  return roundHours(items.reduce((sum, item) => sum + item.hours, 0));
}

/**
 * The person's own calendar for the week shown on My timesheet, beside it.
 * Meetings that are over can be picked, several at once, and added to the
 * timesheet in one go; one already added can be taken off again. The
 * screen keeps which ones are picked, so the timesheet can mark their rows.
 */
export function CalendarPane({
  id,
  weekStart,
  items,
  today,
  lockedReason,
  selected,
  onSelectedChange,
  focusedId,
  onFocus,
  onClose,
}: {
  id: string;
  weekStart: string;
  /** null when the calendar couldn't be loaded */
  items: CalendarItem[] | null;
  today: string;
  /** Why nothing can be added to this week, or null when it can */
  lockedReason: string | null;
  selected: string[];
  onSelectedChange: (ids: string[]) => void;
  focusedId: string | null;
  onFocus: (id: string | null) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [saving, startSaving] = useTransition();
  const days = weekDates(weekStart);
  const list = items ?? [];
  const canAdd = lockedReason === null;

  // Focus moves into the calendar when it opens; Escape closes it
  useEffect(() => {
    panel.current?.focus();
  }, []);

  const chosen = list.filter((item) => selected.includes(item.id) && isAddable(item));
  const ready = list.filter((item) => item.state === "ready");
  const focused = list.find((item) => item.id === focusedId) ?? null;

  function toggle(item: CalendarItem) {
    setMessage(null);
    onFocus(item.id);
    if (!canAdd || !isAddable(item)) return;
    onSelectedChange(
      selected.includes(item.id)
        ? selected.filter((other) => other !== item.id)
        : [...selected, item.id],
    );
  }

  function selectAllReady() {
    setMessage(null);
    onSelectedChange([...new Set([...selected, ...ready.map((item) => item.id)])]);
  }

  function add() {
    const ids = chosen.map((item) => item.id);
    const total = hoursOf(chosen);
    startSaving(async () => {
      const result = await addCalendarTime({ weekStart, commitmentIds: ids });
      if (result.ok) {
        onSelectedChange([]);
        setMessage({
          text: `Added ${formatDuration(total)} from ${ids.length === 1 ? "1 meeting" : `${ids.length} meetings`} to your timesheet.`,
          error: false,
        });
      } else {
        setMessage({ text: result.error, error: true });
      }
    });
  }

  function remove(item: CalendarItem) {
    startSaving(async () => {
      const result = await removeCalendarTime({ weekStart, commitmentId: item.id });
      setMessage(
        result.ok
          ? { text: `Took ${item.title} off your timesheet.`, error: false }
          : { text: result.error, error: true },
      );
    });
  }

  // The hours shown: 08:00 to 18:00, or wider if something is outside them
  const timed = list.filter((item) => !item.allDay);
  const firstHour = Math.min(8, ...timed.map((item) => Math.floor(item.startMinutes / 60)));
  const lastHour = Math.max(18, ...timed.map((item) => Math.ceil(item.endMinutes / 60)));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const allDay = list.filter((item) => item.allDay);
  // All-day items stack in a row above the hours
  const allDayRows = Math.max(0, ...days.map((date) => allDay.filter((item) => item.date === date).length));
  const allDayHeight = allDayRows * 26 + 4;

  let strip: string;
  if (items === null) strip = "Your calendar couldn't be loaded just now. Your timesheet is fine.";
  else if (!canAdd) strip = lockedReason;
  else if (ready.length > 0) {
    strip = `${ready.length === 1 ? "1 accepted meeting isn't" : `${ready.length} accepted meetings aren't`} on your timesheet yet (${formatDuration(hoursOf(ready))}). Click meetings to pick them.`;
  } else if (list.some((item) => item.state === "added")) {
    strip = "Every meeting you accepted this week is on your timesheet.";
  } else {
    strip = "No meetings to add this week.";
  }
  const allReadyPicked = ready.every((item) => selected.includes(item.id));

  return (
    <aside
      id={id}
      ref={panel}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      className="ts-cal glass max-wide:fixed max-wide:inset-y-3 max-wide:right-3 max-wide:z-40 max-wide:w-[min(480px,calc(100vw-1.5rem))] max-wide:shadow-dialog wide:sticky wide:top-3 wide:max-h-[calc(100dvh-4.25rem)] flex flex-col gap-3.5 overflow-y-auto rounded-[22px] px-4 pt-4 pb-5 outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            className="font-heading text-ink m-0 text-[20px] font-semibold"
          >
            Calendar
          </h2>
          <p className="text-sub m-0 mt-0.5 text-xs">
            Work week · {weekRangeLabel(weekStart)} ·{" "}
            <Link href="/calendar" className="text-body underline">
              Open full calendar
            </Link>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close calendar"
          className="focus-ring bg-ink/7 text-ink grid size-10 flex-none place-items-center rounded-full"
        >
          <CrossIcon size={16} />
        </button>
      </div>

      <div className="bg-ink/4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3.5 py-2.5">
        <p className="text-ink m-0 min-w-[180px] flex-1 text-[12.5px]">{strip}</p>
        {canAdd && ready.length > 0 && !allReadyPicked && (
          <button
            type="button"
            onClick={selectAllReady}
            className="focus-ring border-field-border bg-surface text-ink min-h-9 rounded-full border px-3.5 text-xs font-semibold"
          >
            Select all · {formatDuration(hoursOf(ready))}
          </button>
        )}
      </div>

      {/* Days across, hours down; meetings are buttons in reading order */}
      <div className="flex">
        <div aria-hidden="true" className="w-10 flex-none">
          <div className="h-[52px]" />
          {allDay.length > 0 && (
            <div className="text-sub pr-1.5 text-right text-[10.5px]" style={{ height: allDayHeight }}>
              All day
            </div>
          )}
          {hours.map((hour) => (
            <div
              key={hour}
              className="text-sub -translate-y-1.5 pr-1.5 text-right text-[10.5px]"
              style={{ height: HOUR_PX }}
            >
              {String(hour).padStart(2, "0")}:00
            </div>
          ))}
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-5 gap-1">
          {days.map((date) => {
            const { weekday, day } = dateParts(date);
            const isToday = date === today;
            const dayItems = timed.filter((item) => item.date === date);
            const dayAllDay = allDay.filter((item) => item.date === date);
            return (
              <div key={date} role="group" aria-label={shortDate(date)} className="min-w-0">
                <div
                  aria-hidden="true"
                  className={`mb-1 flex h-12 flex-col items-center justify-center rounded-xl ${isToday ? "bg-ink/7" : ""}`}
                >
                  <span className="text-sub text-[10.5px] font-semibold tracking-[0.06em] uppercase">
                    {weekday}
                  </span>
                  <span className="text-ink text-[17px] leading-tight font-semibold">{day}</span>
                </div>
                {allDay.length > 0 && (
                  <div className="relative" style={{ height: allDayHeight }}>
                    {dayAllDay.map((item, index) => (
                      <EventBlock
                        key={item.id}
                        item={item}
                        style={{ top: 2 + index * 26, height: 24, left: 0, right: 0 }}
                        lines={1}
                        picked={selected.includes(item.id)}
                        focused={focusedId === item.id}
                        canAdd={canAdd}
                        onClick={() => toggle(item)}
                      />
                    ))}
                  </div>
                )}
                <div
                  className="ts-cal-col bg-surface/50 relative rounded-[10px]"
                  style={{ height: hours.length * HOUR_PX, ["--ts-hour" as string]: `${HOUR_PX}px` }}
                >
                  {isToday && <NowLine firstHour={firstHour} lastHour={lastHour} />}
                  {layOut(dayItems).map(({ item, lane, clampAt }) => {
                    const top = (item.startMinutes - firstHour * 60) * MINUTE_PX;
                    const height = Math.max(18, (item.endMinutes - item.startMinutes) * MINUTE_PX - 2);
                    const room = clampAt === null ? height : (clampAt - item.startMinutes) * MINUTE_PX;
                    return (
                      <EventBlock
                        key={item.id}
                        item={item}
                        style={{
                          top,
                          height,
                          left: lane === 0 ? 0 : `${Math.min(lane * 38, 60)}%`,
                          right: 0,
                          zIndex: lane,
                          boxShadow: lane > 0 ? "0 0 0 2px var(--surface)" : undefined,
                        }}
                        lines={Math.max(1, Math.floor((room - 6) / 14))}
                        picked={selected.includes(item.id)}
                        focused={focusedId === item.id}
                        canAdd={canAdd}
                        onClick={() => toggle(item)}
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <p
        role="status"
        className={`m-0 text-[12.5px] empty:hidden ${message?.error ? "text-danger" : "text-body"}`}
      >
        {message?.text}
      </p>

      {focused && !(chosen.length > 0 && selected.includes(focused.id)) && (
        <Details
          item={focused}
          canAdd={canAdd}
          picked={selected.includes(focused.id)}
          saving={saving}
          onPick={() => toggle(focused)}
          onRemove={() => remove(focused)}
        />
      )}

      {chosen.length > 0 ? (
        <section
          aria-labelledby={`${id}-picked`}
          className="bg-ink/4 flex flex-col gap-2.5 rounded-[18px] px-4 py-3.5"
        >
          <h3 id={`${id}-picked`} className="text-ink m-0 text-sm font-semibold">
            {chosen.length === 1 ? "1 meeting picked" : `${chosen.length} meetings picked`} ·{" "}
            {formatDuration(hoursOf(chosen))}
          </h3>
          <ul className="m-0 flex list-none flex-col p-0">
            {chosen.map((item) => (
              <li
                key={item.id}
                className="border-row-line flex items-start gap-2 border-t py-2 first:border-t-0 first:pt-0"
              >
                <span
                  aria-hidden="true"
                  data-cat={item.category}
                  className="ts-cal-dot mt-1 size-2.5 flex-none rounded-[3px]"
                />
                <span className="min-w-0 flex-1">
                  <span className="text-ink block text-[13px] font-medium">{item.title}</span>
                  <span className="text-sub block text-[11.5px]">
                    {shortDate(item.date)} · {item.timeLabel} → {item.targetLabel}
                    {item.state === "pending" ? " · not answered" : ""}
                  </span>
                </span>
                <span className="text-ink text-[12.5px] font-semibold whitespace-nowrap">
                  {formatDuration(item.hours)}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectedChange(selected.filter((other) => other !== item.id))}
                  aria-label={`Unpick ${item.title}`}
                  className="focus-ring text-sub -mt-1 grid size-8 flex-none place-items-center rounded-full"
                >
                  <CrossIcon size={13} />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={add}
              disabled={saving}
              className="focus-ring bg-brand-strong shadow-button-red inline-flex min-h-11 items-center gap-2 rounded-full px-5 text-[13px] font-semibold text-white disabled:opacity-60"
            >
              <CalendarIcon size={16} />
              {saving ? "Adding…" : `Add ${formatDuration(hoursOf(chosen))} to your timesheet`}
            </button>
            <button
              type="button"
              onClick={() => onSelectedChange([])}
              disabled={saving}
              className="focus-ring border-ink/20 text-ink min-h-11 rounded-full border px-4 text-[13px] disabled:opacity-60"
            >
              Clear
            </button>
          </div>
        </section>
      ) : (
        !focused &&
        canAdd &&
        items !== null && (
          <p className="text-sub m-0 text-[12.5px]">
            Click the meetings you went to. You can pick several and add them in one go;
            each one goes on the row shown for it.
          </p>
        )
      )}
    </aside>
  );
}

/**
 * Where each block sits in its day: overlapping ones are inset to the right
 * on top of the earlier one, which then shows only the lines above them.
 */
function layOut(items: CalendarItem[]) {
  const sorted = [...items].sort(
    (a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes,
  );
  const placed: { item: CalendarItem; lane: number; clampAt: number | null }[] = [];
  for (const item of sorted) {
    const under = placed.filter(
      (other) =>
        other.item.startMinutes < item.endMinutes && item.startMinutes < other.item.endMinutes,
    );
    const lane = under.length === 0 ? 0 : Math.max(...under.map((other) => other.lane)) + 1;
    for (const other of under) {
      if (other.clampAt === null || item.startMinutes < other.clampAt) {
        other.clampAt = Math.max(other.item.startMinutes + 15, item.startMinutes);
      }
    }
    placed.push({ item, lane, clampAt: null });
  }
  return placed;
}

function stateNote(item: CalendarItem, picked: boolean): string {
  if (item.state === "added") return "on your timesheet";
  if (isAddable(item)) return picked ? "picked" : `can be added, ${formatDuration(item.hours)}`;
  if (item.state === "future") return "not over yet";
  if (item.state === "covered") return "already counted";
  return "not added";
}

function EventBlock({
  item,
  style,
  lines,
  picked,
  focused,
  canAdd,
  onClick,
}: {
  item: CalendarItem;
  style: CSSProperties;
  lines: number;
  picked: boolean;
  focused: boolean;
  canAdd: boolean;
  onClick: () => void;
}) {
  const addable = canAdd && isAddable(item);
  const muted = ["covered", "declined", "info", "focus"].includes(item.state);
  return (
    <button
      type="button"
      data-cat={item.category}
      data-pending={item.state === "pending" ? "" : undefined}
      data-muted={muted ? "" : undefined}
      data-focused={focused ? "" : undefined}
      aria-pressed={addable ? picked : undefined}
      aria-label={`${item.title}, ${shortDate(item.date)}, ${item.timeLabel}: ${stateNote(item, picked)}`}
      title={`${item.title} · ${item.timeLabel}`}
      onClick={onClick}
      className="ts-cal-ev"
      style={style}
    >
      <span className="ts-cal-title" style={{ WebkitLineClamp: lines }}>
        {item.title}
      </span>
      {item.state === "added" && (
        <span
          aria-hidden="true"
          className="bg-ink text-background absolute top-[3px] right-[3px] grid size-[13px] place-items-center rounded-full"
        >
          <TickIcon size={9} strokeWidth={3} />
        </span>
      )}
      {addable && (
        <span
          aria-hidden="true"
          className={`absolute top-[3px] right-[3px] grid size-[13px] place-items-center rounded-[3px] border ${
            picked ? "bg-ink text-background border-ink" : "bg-surface border-current"
          }`}
        >
          {picked && <TickIcon size={9} strokeWidth={3} />}
        </span>
      )}
    </button>
  );
}

function NowLine({ firstHour, lastHour }: { firstHour: number; lastHour: number }) {
  const [minutes, setMinutes] = useState<number | null>(null);
  useEffect(() => {
    // Colombo time; updated every minute while the calendar is open
    const read = () => {
      const now = new Date();
      setMinutes((now.getUTCHours() * 60 + now.getUTCMinutes() + COLOMBO_OFFSET_MINUTES) % 1440);
    };
    read();
    const timer = window.setInterval(read, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (minutes === null || minutes < firstHour * 60 || minutes > lastHour * 60) return null;
  return (
    <div
      aria-hidden="true"
      className="bg-brand absolute right-0 left-0 z-10 h-0.5"
      style={{ top: (minutes - firstHour * 60) * MINUTE_PX }}
    />
  );
}

function Details({
  item,
  canAdd,
  picked,
  saving,
  onPick,
  onRemove,
}: {
  item: CalendarItem;
  canAdd: boolean;
  picked: boolean;
  saving: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const scope = item.scopeName ? ` · ${item.scopeName}` : "";
  return (
    <section aria-label="Selected commitment" className="bg-ink/4 rounded-[18px] px-4 py-3.5">
      <p className="text-sub m-0 flex items-center gap-2 text-[11.5px]">
        <span aria-hidden="true" data-cat={item.category} className="ts-cal-dot size-2.5 rounded-[3px]" />
        {CATEGORY_LABEL[item.category]}
        {scope} · {KIND_LABEL[item.kind]}
      </p>
      <h3 className="text-ink m-0 mt-1.5 text-[15px] font-semibold">{item.title}</h3>
      <p className="text-ink m-0 mt-0.5 text-[13px]">
        {shortDate(item.date)} · {item.timeLabel}
      </p>
      <p
        className={`m-0 mt-2 text-[12.5px] ${item.added?.moved ? "text-danger" : "text-body"}`}
      >
        {item.reason}
      </p>
      {item.state === "added" && canAdd && (
        <button
          type="button"
          onClick={onRemove}
          disabled={saving}
          className="focus-ring border-ink/20 text-ink mt-3 min-h-10 rounded-full border px-4 text-[13px] disabled:opacity-60"
        >
          {saving ? "Removing…" : "Take it off my timesheet"}
        </button>
      )}
      {isAddable(item) && canAdd && !picked && (
        <button
          type="button"
          onClick={onPick}
          className="focus-ring bg-ink text-background mt-3 min-h-10 rounded-full px-4 text-[13px] font-semibold"
        >
          Pick it · {formatDuration(item.hours)} to {item.targetLabel}
        </button>
      )}
    </section>
  );
}
