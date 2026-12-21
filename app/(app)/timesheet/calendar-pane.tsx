"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { CrossIcon, TickIcon } from "@/components/layout/icons";
import { KIND_LABEL, isTimeSpent } from "@/lib/calendar/kinds";
import { COLOMBO_OFFSET_MINUTES } from "@/lib/calendar/time";
import {
  addedSummary,
  formatMinutes,
  type CalendarItem,
  type CalendarWeekView,
} from "@/lib/timesheet/calendar-autofill";
import { dateParts, shortDate, weekDates, weekRangeLabel } from "@/lib/timesheet/week";
import { classifyPersonal, decideActivity, type ActionResult } from "./actions";
import { ActivityButtons, activityStatus, type ActivityChoice } from "./activity-list";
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

/** What was done, for the status line */
const DONE: Record<ActivityChoice, string> = {
  include: "is on your timesheet",
  remove: "is off your timesheet. It's still on your calendar",
  notAttended: "is marked as not attended",
};

/**
 * The person's own calendar for the week shown on My timesheet, beside it.
 * Activities that are over are already counted; here the person sees which
 * ones, why others aren't, and can correct it. Opening it is never needed.
 */
export function CalendarPane({
  id,
  weekStart,
  view,
  today,
  lockedReason,
  focusedKey,
  onFocus,
  onClose,
}: {
  id: string;
  weekStart: string;
  /** null when the calendar couldn't be loaded */
  view: CalendarWeekView | null;
  today: string;
  /** Why nothing on this week can be changed, or null when it can */
  lockedReason: string | null;
  /** The key of the activity being looked at */
  focusedKey: string | null;
  onFocus: (key: string | null) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [saving, startSaving] = useTransition();
  const days = weekDates(weekStart);
  const list = view?.items ?? [];
  const canChange = lockedReason === null;

  // Focus moves into the calendar when it opens; Escape closes it
  useEffect(() => {
    panel.current?.focus();
  }, []);

  const focused = list.find((item) => item.key === focusedKey) ?? null;

  function look(item: CalendarItem) {
    setMessage(null);
    onFocus(item.key);
  }

  function run(change: () => Promise<ActionResult>, done: string) {
    startSaving(async () => {
      const result = await change();
      setMessage(
        result.ok ? { text: done, error: false } : { text: result.error, error: true },
      );
    });
  }

  function decide(item: CalendarItem, choice: ActivityChoice) {
    run(
      () => decideActivity({ weekStart, commitmentId: item.id, choice }),
      `${item.title} ${DONE[choice]}.`,
    );
  }

  function classify(item: CalendarItem, countsAsWork: boolean) {
    run(
      () => classifyPersonal({ weekStart, commitmentId: item.id, countsAsWork }),
      `${item.title} is marked as ${countsAsWork ? "work" : "private"}.`,
    );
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
  if (view === null) strip = "Your calendar couldn't be loaded just now. Your timesheet is fine.";
  else if (!canChange) strip = lockedReason;
  else if (view.added.activities > 0) {
    strip = `${addedSummary(view.added)}. Click one to see or change how it's counted.`;
  } else {
    strip = "Meetings, learning and focus time are added to your timesheet when they're over.";
  }
  const counted = list.filter((item) => item.state === "counted");
  const others = list.filter((item) => item.state !== "counted");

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
                        key={item.key}
                        item={item}
                        style={{ top: 2 + index * 26, height: 24, left: 0, right: 0 }}
                        lines={1}
                        focused={focusedKey === item.key}
                        onClick={() => look(item)}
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
                        key={item.key}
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
                        focused={focusedKey === item.key}
                        onClick={() => look(item)}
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

      {focused && (
        <Details
          item={focused}
          canChange={canChange}
          saving={saving}
          onDecide={decide}
          onClassify={classify}
        />
      )}

      <ItemList
        title="Counted on your timesheet"
        items={counted}
        focusedKey={focusedKey}
        onLook={look}
      />
      <ItemList title="Not counted" items={others} focusedKey={focusedKey} onLook={look} />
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

/** Every activity of the week in words: when, how long, where it counts */
function ItemList({
  title,
  items,
  focusedKey,
  onLook,
}: {
  title: string;
  items: CalendarItem[];
  focusedKey: string | null;
  onLook: (item: CalendarItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="text-ink m-0 mb-1 text-[13px] font-semibold">
        {title} <span className="text-sub font-normal">· {items.length}</span>
      </h3>
      <ul className="m-0 flex list-none flex-col p-0">
        {items.map((item) => (
          <li key={item.key} className="border-row-line border-t">
            <button
              type="button"
              aria-current={focusedKey === item.key || undefined}
              onClick={() => onLook(item)}
              className="focus-ring hover:bg-ink/4 aria-[current]:bg-ink/6 flex w-full items-start gap-2 rounded-lg px-1.5 py-2 text-left"
            >
              <span
                aria-hidden="true"
                data-cat={item.category}
                className="ts-cal-dot mt-1 size-2.5 flex-none rounded-[3px]"
              />
              <span className="min-w-0 flex-1">
                <span className="text-ink block text-[13px] font-medium wrap-break-word">
                  {item.title}
                </span>
                <span className="text-sub block text-[11.5px]">
                  {KIND_LABEL[item.kind]} · {shortDate(item.date)}, {item.timeLabel}
                  {item.scopeName ? ` · ${item.scopeName}` : ""}
                </span>
              </span>
              <span
                className={`flex-none text-right text-[12px] whitespace-nowrap ${item.state === "counted" ? "text-ink font-semibold" : "text-sub"}`}
              >
                {activityStatus(item)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function EventBlock({
  item,
  style,
  lines,
  focused,
  onClick,
}: {
  item: CalendarItem;
  style: CSSProperties;
  lines: number;
  focused: boolean;
  onClick: () => void;
}) {
  const counted = item.state === "counted";
  return (
    <button
      type="button"
      data-cat={item.category}
      data-pending={item.state === "pending" ? "" : undefined}
      data-muted={counted || item.state === "pending" || item.state === "future" ? undefined : ""}
      data-focused={focused ? "" : undefined}
      aria-label={`${item.title}, ${shortDate(item.date)}, ${item.timeLabel}: ${counted ? "on your timesheet" : activityStatus(item)}`}
      title={`${item.title} · ${item.timeLabel}`}
      onClick={onClick}
      className="ts-cal-ev"
      style={style}
    >
      <span className="ts-cal-title" style={{ WebkitLineClamp: lines }}>
        {item.title}
      </span>
      {counted && (
        <span
          aria-hidden="true"
          className="bg-ink text-background absolute top-[3px] right-[3px] grid size-[13px] place-items-center rounded-full"
        >
          <TickIcon size={9} strokeWidth={3} />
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
  canChange,
  saving,
  onDecide,
  onClassify,
}: {
  item: CalendarItem;
  canChange: boolean;
  saving: boolean;
  onDecide: (item: CalendarItem, choice: ActivityChoice) => void;
  onClassify: (item: CalendarItem, countsAsWork: boolean) => void;
}) {
  const scope = item.scopeName ? ` · ${item.scopeName}` : "";
  const canClassify = item.category === "PERSONAL" && isTimeSpent(item.kind);
  const isWork = item.state !== "private" && item.state !== "unclassified";
  return (
    <section aria-label="Selected activity" className="bg-ink/4 rounded-[18px] px-4 py-3.5">
      <p className="text-sub m-0 flex items-center gap-2 text-[11.5px]">
        <span aria-hidden="true" data-cat={item.category} className="ts-cal-dot size-2.5 rounded-[3px]" />
        {CATEGORY_LABEL[item.category]}
        {scope} · {KIND_LABEL[item.kind]}
      </p>
      <h3 className="text-ink m-0 mt-1.5 text-[15px] font-semibold">{item.title}</h3>
      <p className="text-ink m-0 mt-0.5 text-[13px]">
        {shortDate(item.date)} · {item.timeLabel}
        {item.allDay ? "" : ` · ${formatMinutes(item.minutes)}`}
      </p>
      <p className="text-body m-0 mt-2 text-[12.5px]">{item.reason}</p>
      {canChange && (
        <div className="mt-3 flex flex-wrap gap-1.5 empty:hidden">
          <ActivityButtons item={item} disabled={saving} onDecide={onDecide} />
          {canClassify && (
            <button
              type="button"
              disabled={saving}
              onClick={() => onClassify(item, !isWork)}
              className="focus-ring border-field-border bg-field-bg text-ink min-h-9 rounded-full border px-3 text-xs disabled:opacity-50"
            >
              {isWork ? "Mark as private" : "Count as work"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
