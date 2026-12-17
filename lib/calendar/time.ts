/*
 * Calendar date and time rules.
 * - Timed commitments are stored as UTC instants.
 * - Everything is shown in Asia/Colombo (UTC+05:30, no daylight saving).
 * - All-day commitments keep their intended local date as a "YYYY-MM-DD" key.
 * Pure functions only, so they can be unit-tested without a database.
 */

export const CALENDAR_TIME_ZONE = "Asia/Colombo";
/** Asia/Colombo has been fixed at UTC+05:30 since 2006. */
export const COLOMBO_OFFSET_MINUTES = 330;
/** All-day reminders are calculated from 9:00 AM local time. */
export const ALL_DAY_REFERENCE_HOUR = 9;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/;

export type DateKey = string; // "YYYY-MM-DD" in Asia/Colombo

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function isDateKey(value: string): boolean {
  const match = DATE_KEY.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3]));
  return dateKeyFromUtcParts(date) === value;
}

function dateKeyFromUtcParts(date: Date): DateKey {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** The Asia/Colombo calendar date of an instant. */
export function colomboDateKey(instant: Date): DateKey {
  return dateKeyFromUtcParts(
    new Date(instant.getTime() + COLOMBO_OFFSET_MINUTES * MINUTE_MS),
  );
}

/** Minutes since local midnight in Asia/Colombo. */
export function colomboMinutesOfDay(instant: Date): number {
  const shifted = new Date(
    instant.getTime() + COLOMBO_OFFSET_MINUTES * MINUTE_MS,
  );
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** Converts a Colombo date and "HH:mm" time to the UTC instant to store. */
export function colomboLocalToUtc(dateKey: DateKey, timeOfDay: string): Date {
  if (!isDateKey(dateKey)) throw new RangeError(`Invalid date: ${dateKey}`);
  const time = TIME_OF_DAY.exec(timeOfDay);
  if (!time) throw new RangeError(`Invalid time: ${timeOfDay}`);
  const [y, m, d] = dateKey.split("-").map(Number);
  const localAsUtc = Date.UTC(y, m - 1, d, +time[1], +time[2]);
  return new Date(localAsUtc - COLOMBO_OFFSET_MINUTES * MINUTE_MS);
}

/** UTC start and end of a Colombo calendar day: [start, end). */
export function colomboDayBounds(dateKey: DateKey): { start: Date; end: Date } {
  const start = colomboLocalToUtc(dateKey, "00:00");
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** The 9:00 AM Colombo instant used as the reminder anchor for an all-day commitment. */
export function allDayReferenceUtc(dateKey: DateKey): Date {
  return colomboLocalToUtc(dateKey, `${pad(ALL_DAY_REFERENCE_HOUR)}:00`);
}

export function addDaysToKey(dateKey: DateKey, days: number): DateKey {
  if (!isDateKey(dateKey)) throw new RangeError(`Invalid date: ${dateKey}`);
  const [y, m, d] = dateKey.split("-").map(Number);
  return dateKeyFromUtcParts(new Date(Date.UTC(y, m - 1, d + days)));
}

/** 0 = Monday … 6 = Sunday */
export function weekdayIndex(dateKey: DateKey): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

/** Monday to Friday of the week that contains dateKey. */
export function workWeekKeys(dateKey: DateKey): DateKey[] {
  const monday = addDaysToKey(dateKey, -weekdayIndex(dateKey));
  return [0, 1, 2, 3, 4].map((offset) => addDaysToKey(monday, offset));
}

/** Every date shown in a Monday-first month grid (whole weeks, 35 or 42 days). */
export function monthGridKeys(dateKey: DateKey): DateKey[] {
  const [y, m] = dateKey.split("-").map(Number);
  const first = `${y}-${pad(m)}-01`;
  const start = addDaysToKey(first, -weekdayIndex(first));
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = Math.ceil((weekdayIndex(first) + daysInMonth) / 7) * 7;
  return Array.from({ length: cells }, (_, i) => addDaysToKey(start, i));
}

export type CalendarView = "day" | "workweek" | "month";

/** The date reached by the Previous / Next buttons for a view. */
export function shiftPeriod(
  dateKey: DateKey,
  view: CalendarView,
  direction: -1 | 1,
): DateKey {
  if (view === "day") {
    return addDaysToKey(dateKey, direction);
  }
  if (view === "workweek") {
    return addDaysToKey(dateKey, 7 * direction);
  }
  const [y, m, d] = dateKey.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + direction, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return dateKeyFromUtcParts(target);
}

/** End must be strictly later than start. */
export function isValidRange(start: Date, end: Date): boolean {
  return (
    Number.isFinite(start.getTime()) &&
    Number.isFinite(end.getTime()) &&
    end.getTime() > start.getTime()
  );
}

const timeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: CALENDAR_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const shortDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: CALENDAR_TIME_ZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});

const longDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: CALENDAR_TIME_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
});

/** "09:30" (24-hour, as in the redesign) in Asia/Colombo */
export function formatColomboTime(instant: Date): string {
  return timeFormatter.format(instant);
}

/** "Thursday, 17 December" for a Colombo date key */
export function formatLongDate(dateKey: DateKey): string {
  const parts = longDateFormatter.formatToParts(allDayReferenceUtc(dateKey));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("weekday")}, ${part("day")} ${part("month")}`;
}

/** "Thu 17 Dec" */
export function formatShortDate(instant: Date): string {
  return shortDateFormatter.format(instant).replace(",", "");
}

/** "Thu 17 Dec, 14:00" */
export function formatShortDateTime(instant: Date): string {
  return `${formatShortDate(instant)}, ${formatColomboTime(instant)}`;
}

/** "14:00 – 15:00", or "All day" */
export function formatTimeRange(
  start: Date,
  end: Date,
  allDay: boolean,
): string {
  return allDay
    ? "All day"
    : `${formatColomboTime(start)} – ${formatColomboTime(end)}`;
}
