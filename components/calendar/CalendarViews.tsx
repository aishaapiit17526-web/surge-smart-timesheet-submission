"use client";
import { useEffect, useRef } from "react";
import {
  colomboDateKey,
  colomboMinutesOfDay,
  formatColomboTime,
  monthGridKeys,
  weekdayIndex,
  type DateKey,
} from "@/lib/calendar/time";
import type { Item, NonWorkingDate } from "./api";

const HOUR_PX = 52;
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayNum = (key: DateKey) => Number(key.slice(8, 10));

function label(item: Item) {
  const time = item.allDay
    ? "All day"
    : `${formatColomboTime(new Date(item.start))} – ${formatColomboTime(new Date(item.end))}`;
  const status =
    item.myStatus && item.myStatus !== "ACCEPTED"
      ? `, ${item.myStatus.toLowerCase()}`
      : "";
  const who = item.personName ? `${item.personName}: ` : "";
  return `${who}${item.busy ? "Busy" : item.title}, ${time}${item.scopeName ? `, ${item.scopeName}` : ""}${status}`;
}

const TYPE_LABEL: Record<NonWorkingDate["types"][number], string> = {
  PUBLIC: "Public holiday",
  POYA: "Poya day",
  COMPANY: "Company holiday",
};

/** A non-working day marker: shown, never clickable, never a commitment. */
function Holiday({ day }: { day: NonWorkingDate }) {
  const name = day.names.join(" · ");
  const kinds = day.types.map((t) => TYPE_LABEL[t]).join(", ");
  return (
    <div className="sc-holiday" title={`${name} (${kinds})`}>
      <span className="sc-sr">{kinds}: </span>
      {name}
    </div>
  );
}

/** Title lines a timed block can show, and whether its time fits on its own row. */
export function blockLayout(heightPx: number): {
  lines: 1 | 2;
  stacked: boolean;
  tight: boolean;
} {
  // 15px per title line, 13px time row, 8px padding (4px when tight), 2px border.
  if (heightPx - 10 >= 2 * 15 + 1 + 13)
    return { lines: 2, stacked: true, tight: false };
  if (heightPx - 10 >= 30) return { lines: 2, stacked: false, tight: false };
  if (heightPx - 6 >= 30) return { lines: 2, stacked: false, tight: true };
  return { lines: 1, stacked: false, tight: heightPx < 30 };
}

export function EventButton({
  item,
  onOpen,
  compact,
  lines,
  stacked,
  tight,
  style,
}: {
  item: Item;
  onOpen: (item: Item) => void;
  /** Chip without a time row (month cells, team rows, all-day row). */
  compact?: boolean;
  /** Title lines before truncating; default 2. */
  lines?: 1 | 2;
  /** Start – end time on its own row below the title. */
  stacked?: boolean;
  /** Less padding, for very short blocks. */
  tight?: boolean;
  style?: React.CSSProperties;
}) {
  const start = new Date(item.start);
  const cat = item.busy ? "BUSY" : (item.category ?? "BUSY");
  const startTime = item.allDay ? "" : formatColomboTime(start);
  const title = item.busy ? "Busy" : item.title;
  const full = label(item);
  const showRow = !compact && stacked !== false && !item.allDay;
  const cls = ["sc-ev", compact && "sc-compact", tight && "sc-tight"]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type="button"
      className={cls}
      data-cat={cat}
      data-status={item.myStatus}
      style={
        {
          ...style,
          "--sc-lines": lines ?? 2,
        } as React.CSSProperties
      }
      aria-label={full}
      title={full}
      disabled={item.busy}
      onClick={() => !item.busy && onOpen(item)}
    >
      <span className="sc-ev-title">
        {!showRow && startTime && (
          <span className="sc-ev-time">{startTime}</span>
        )}
        {title}
      </span>
      {showRow && (
        <span className="sc-ev-time">
          {startTime} – {formatColomboTime(new Date(item.end))}
        </span>
      )}
      {!compact && item.myStatus === "PENDING" && (
        <small className="sc-ev-sub">Awaiting your response</small>
      )}
      {!compact && item.myStatus === "DECLINED" && (
        <small className="sc-ev-sub">Declined</small>
      )}
    </button>
  );
}

/** Side-by-side columns for overlapping items (declined/informational ones can overlap). */
function layout(items: Item[]) {
  const sorted = [...items].sort(
    (a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end),
  );
  const placed: { item: Item; col: number; cols: number }[] = [];
  let cluster: typeof placed = [];
  let clusterEnd = "";
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((p) => p.col + 1));
    cluster.forEach((p) => (p.cols = cols));
    cluster = [];
  };
  for (const item of sorted) {
    if (cluster.length && item.start >= clusterEnd) flush();
    const used = new Set(
      cluster.filter((p) => p.item.end > item.start).map((p) => p.col),
    );
    let col = 0;
    while (used.has(col)) col += 1;
    const entry = { item, col, cols: 1 };
    cluster.push(entry);
    placed.push(entry);
    clusterEnd = clusterEnd && clusterEnd > item.end ? clusterEnd : item.end;
  }
  flush();
  return placed;
}

export function TimeGrid({
  days,
  items,
  today,
  now,
  onOpen,
  nonWorkingDays = [],
}: {
  days: DateKey[];
  items: Item[];
  today: DateKey;
  now: Date;
  onOpen: (item: Item) => void;
  nonWorkingDays?: NonWorkingDate[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 8 * HOUR_PX - 8;
  }, []);
  const columns = `64px repeat(${days.length}, minmax(0, 1fr))`;
  const byDay = (day: DateKey, allDay: boolean) =>
    items.filter(
      (i) => i.allDay === allDay && colomboDateKey(new Date(i.start)) === day,
    );
  const nowTop = (colomboMinutesOfDay(now) / 60) * HOUR_PX;

  return (
    <div className="sc-panel">
      <div className="sc-grid-scroll" ref={scroller}>
        <div className="sc-tg">
          {/* Day headings and the all-day row stay visible while the hours scroll. */}
          <div className="sc-tg-sticky">
            <div
              className="sc-tg-head"
              style={{ gridTemplateColumns: columns }}
            >
              <div />
              {days.map((d) => (
                <div
                  key={d}
                  className="sc-dayhead"
                  data-today={d === today}
                  aria-current={d === today ? "date" : undefined}
                >
                  <strong>{dayNum(d)}</strong>
                  {DAY_NAMES[weekdayIndex(d)]}
                </div>
              ))}
            </div>
            <div className="sc-allday" style={{ gridTemplateColumns: columns }}>
              <div className="sc-gutter" style={{ paddingTop: 8 }}>
                All day
              </div>
              {days.map((d) => (
                <div key={d}>
                  {nonWorkingDays
                    .filter((h) => h.date === d)
                    .map((h) => (
                      <Holiday key={h.date} day={h} />
                    ))}
                  {byDay(d, true).map((i, n) => (
                    <EventButton
                      key={i.id ?? `b${n}`}
                      item={i}
                      onOpen={onOpen}
                      compact
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
          <div className="sc-tg-body" style={{ gridTemplateColumns: columns }}>
            <div>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="sc-gutter" style={{ height: HOUR_PX }}>
                  {h > 0 && (
                    <span className="sc-hourlabel">
                      {String(h).padStart(2, "0")}:00
                    </span>
                  )}
                </div>
              ))}
            </div>
            {days.map((d) => (
              <div key={d} className="sc-col" data-today={d === today}>
                {Array.from({ length: 24 }, (_, h) => (
                  <div
                    key={h}
                    className="sc-hour"
                    style={{ height: HOUR_PX }}
                  />
                ))}
                {layout(byDay(d, false)).map(({ item, col, cols }, n) => {
                  const start = new Date(item.start);
                  const minutes =
                    (new Date(item.end).getTime() - start.getTime()) / 60_000;
                  const top = (colomboMinutesOfDay(start) / 60) * HOUR_PX;
                  const height = Math.max((minutes / 60) * HOUR_PX - 2, 22);
                  return (
                    <EventButton
                      key={item.id ?? `b${n}`}
                      item={item}
                      onOpen={onOpen}
                      {...blockLayout(height)}
                      style={{
                        top: top + 1,
                        height,
                        left: `calc(${(100 / cols) * col}% + 3px)`,
                        width: `calc(${100 / cols}% - 6px)`,
                      }}
                    />
                  );
                })}
                {d === today && (
                  <div
                    className="sc-now"
                    style={{ top: nowTop }}
                    aria-label={`Current time ${formatColomboTime(now)}`}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MonthGrid({
  date,
  items,
  today,
  onOpen,
  onPickDay,
  nonWorkingDays = [],
}: {
  date: DateKey;
  items: Item[];
  today: DateKey;
  onOpen: (item: Item) => void;
  onPickDay: (day: DateKey) => void;
  nonWorkingDays?: NonWorkingDate[];
}) {
  const keys = monthGridKeys(date);
  const month = date.slice(0, 7);
  return (
    <div className="sc-panel">
      <div className="sc-month" role="grid" aria-label="Month">
        {DAY_NAMES.map((d) => (
          <div key={d} className="sc-month-h" role="columnheader">
            {d}
          </div>
        ))}
        {keys.map((k) => {
          const dayItems = items
            .filter((i) => colomboDateKey(new Date(i.start)) === k)
            .sort(
              (a, b) =>
                Number(b.allDay) - Number(a.allDay) ||
                a.start.localeCompare(b.start),
            );
          return (
            <div
              key={k}
              className="sc-mcell"
              data-out={!k.startsWith(month)}
              role="gridcell"
            >
              <button
                type="button"
                className="sc-mnum"
                data-today={k === today}
                onClick={() => onPickDay(k)}
                aria-label={`Open ${k} in day view`}
              >
                {dayNum(k)}
              </button>
              {nonWorkingDays
                .filter((h) => h.date === k)
                .map((h) => (
                  <Holiday key={h.date} day={h} />
                ))}
              {dayItems.slice(0, 3).map((i, n) => (
                <EventButton
                  key={i.id ?? `b${n}`}
                  item={i}
                  onOpen={onOpen}
                  compact
                />
              ))}
              {dayItems.length > 3 && (
                <button
                  type="button"
                  className="sc-more"
                  onClick={() => onPickDay(k)}
                >
                  +{dayItems.length - 3} more
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface TeamRow {
  id: string;
  fullName: string;
  jobTitle: string;
  projectRole: string | null;
}

export function TeamGrid({
  days,
  rows,
  items,
  today,
  onOpen,
  onPerson,
  onAdd,
}: {
  days: DateKey[];
  rows: TeamRow[];
  items: Record<string, Item[]>;
  today: DateKey;
  onOpen: (item: Item) => void;
  onPerson: (row: TeamRow) => void;
  onAdd?: (row: TeamRow, day: DateKey) => void;
}) {
  const columns = `200px repeat(${days.length}, minmax(0, 1fr))`;
  if (!rows.length)
    return (
      <div className="sc-panel sc-empty">Nobody is in this calendar yet.</div>
    );
  return (
    <div className="sc-panel">
      <div className="sc-grid-scroll">
        <div className="sc-team" style={{ gridTemplateColumns: columns }}>
          <div
            className="sc-tg-head"
            style={{ gridColumn: "1 / -1", gridTemplateColumns: columns }}
          >
            <div />
            {days.map((d) => (
              <div key={d} className="sc-dayhead" data-today={d === today}>
                <strong>{dayNum(d)}</strong>
                {DAY_NAMES[weekdayIndex(d)]}
              </div>
            ))}
          </div>
          {rows.map((row) => (
            <div key={row.id} style={{ display: "contents" }}>
              <div className="sc-person">
                <button type="button" onClick={() => onPerson(row)}>
                  {row.fullName}
                </button>
                <small>{row.projectRole ?? row.jobTitle}</small>
              </div>
              {days.map((d) => (
                <div key={d} className="sc-tcell">
                  {(items[row.id] ?? [])
                    .filter((i) => colomboDateKey(new Date(i.start)) === d)
                    .map((i, n) => (
                      <EventButton
                        key={(i.id ?? "b") + n}
                        item={i}
                        onOpen={onOpen}
                        compact
                      />
                    ))}
                  {onAdd && (
                    <button
                      type="button"
                      className="sc-add"
                      onClick={() => onAdd(row, d)}
                      aria-label={`Add a commitment for ${row.fullName} on ${d}`}
                    >
                      + Add
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
