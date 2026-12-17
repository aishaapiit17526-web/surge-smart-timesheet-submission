/*
 * Plain helpers for the My timesheet page: dates, hours and calendar maths.
 * No React and no database, so they are easy to unit-test.
 *
 * Dates are "YYYY-MM-DD" strings and times are "HH:MM" (24-hour) strings.
 * Keeping them as strings avoids time-zone surprises: "2026-12-16" is the
 * same day for everyone.
 */

/** First and last hour shown on the calendar */
export const DAY_START_HOUR = 9;
export const DAY_END_HOUR = 17;

/** Hours expected in a normal week. More than this is overtime. */
export const WEEKLY_TARGET_HOURS = 40;

export interface TimesheetProject {
  id: string;
  code: string;
  name: string;
}

/** Time already in the time report */
export interface TimeEntry {
  id: string;
  projectId: string;
  date: string;
  start: string;
  end: string;
  note: string;
}

/** A meeting from Outlook or Teams that isn't in the time report yet */
export interface CalendarMeeting {
  id: string;
  title: string;
  date: string;
  start: string;
  end: string;
  source: "Outlook" | "Teams";
}

/** Same values as TimesheetStatus in prisma/schema.prisma */
export type TimesheetStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

/** One week's timesheet: its status and the time in it */
export interface TimesheetWeek {
  weekStart: string;
  status: TimesheetStatus;
  /** Shown on the status chip, e.g. "Approved · Ruwan Perera" */
  statusLabel: string;
  /** e.g. "Submitted Fri 11 Dec", or "Not submitted yet" */
  submittedNote: string;
  /** The approver's note, or "" */
  decisionNote: string;
  entries: TimeEntry[];
  meetings: CalendarMeeting[];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parseDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** 570 -> "09:30" */
export function fromMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** "2026-12-14" plus 2 days -> "2026-12-16" */
export function addDays(date: string, days: number): string {
  const d = parseDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The five working days (Mon to Fri) of the week that starts on `weekStart` */
export function weekDates(weekStart: string): string[] {
  return [0, 1, 2, 3, 4].map((offset) => addDays(weekStart, offset));
}

/** "2026-12-16" -> { weekday: "Wed", day: 16, month: "Dec" } */
export function dateParts(date: string) {
  const d = parseDate(date);
  return {
    weekday: WEEKDAYS[d.getUTCDay()],
    day: d.getUTCDate(),
    month: MONTHS[d.getUTCMonth()],
    year: d.getUTCFullYear(),
  };
}

/** "2026-12-16" -> "Wed, 16 Dec 2026" */
export function formatLongDate(date: string): string {
  const { weekday, day, month, year } = dateParts(date);
  return `${weekday}, ${day} ${month} ${year}`;
}

/** "2026-12-14" -> "14–18 Dec", or "30 Nov–4 Dec" across two months */
export function weekRangeLabel(weekStart: string): string {
  const first = dateParts(weekStart);
  const last = dateParts(addDays(weekStart, 4));
  return first.month === last.month
    ? `${first.day}–${last.day} ${last.month}`
    : `${first.day} ${first.month}–${last.day} ${last.month}`;
}

/** "09:30" -> 570 (minutes after midnight) */
export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Hours between two times, e.g. "14:00" to "17:00" -> 3. Never negative. */
export function durationHours(start: string, end: string): number {
  return Math.max(0, (toMinutes(end) - toMinutes(start)) / 60);
}

/** 3.5 -> "3.5 h", 8 -> "8 h" */
export function formatHours(hours: number): string {
  return `${Math.round(hours * 100) / 100} h`;
}

/** Total hours of a list of entries */
export function totalHours(entries: TimeEntry[]): number {
  return entries.reduce(
    (sum, entry) => sum + durationHours(entry.start, entry.end),
    0,
  );
}

/** Hours logged on one date */
export function hoursOnDate(entries: TimeEntry[], date: string): number {
  return totalHours(entries.filter((entry) => entry.date === date));
}

/** Hours above the weekly target, or 0 */
export function overtimeHours(
  total: number,
  target: number = WEEKLY_TARGET_HOURS,
): number {
  return Math.max(0, total - target);
}

/** Time can be added to today and earlier days, never to future days. */
export function canLogTime(date: string, today: string): boolean {
  return date <= today;
}

/**
 * Drafts and weeks sent back by the approver can still be changed.
 * Submitted and approved weeks are read only.
 */
export function isWeekEditable(status: TimesheetStatus): boolean {
  return status === "DRAFT" || status === "REJECTED";
}

/** The latest day of a week that can take time: today, or Friday for a past week */
export function lastLoggableDay(weekStart: string, today: string): string {
  const days = weekDates(weekStart).filter((date) => canLogTime(date, today));
  return days[days.length - 1] ?? weekStart;
}

/** The reminder goes out this many hours after the working week ends */
export const REMINDER_DELAY_HOURS = 1;

/**
 * When to remind someone to submit: one hour after the week's working hours,
 * so Friday 17:00 + 1 h = Friday 18:00.
 */
export function submitReminderAt(weekStart: string): {
  date: string;
  time: string;
} {
  return {
    date: addDays(weekStart, 4),
    time: fromMinutes((DAY_END_HOUR + REMINDER_DELAY_HOURS) * 60),
  };
}

/** True once the reminder time has passed and the week still isn't submitted */
export function isReminderDue(
  week: TimesheetWeek,
  today: string,
  now: string,
): boolean {
  if (!isWeekEditable(week.status)) return false;
  const { date, time } = submitReminderAt(week.weekStart);
  // "2026-12-11" and "18:00" can be compared as text because they are padded
  return today > date || (today === date && now >= time);
}

/** Where a block sits in a day column, in pixels from the top of 09:00 */
export function blockPosition(
  start: string,
  end: string,
  pxPerHour: number,
): { top: number; height: number } {
  const dayStart = DAY_START_HOUR * 60;
  const top = ((toMinutes(start) - dayStart) / 60) * pxPerHour;
  const height = ((toMinutes(end) - toMinutes(start)) / 60) * pxPerHour;
  return { top, height };
}

export interface NewEntryInput {
  date: string;
  start: string;
  end: string;
  projectId: string;
  note: string;
}

/**
 * Checks a new entry before it is added. Returns an error message for the
 * person, or null when it is fine.
 */
export function checkNewEntry(
  input: NewEntryInput,
  today: string,
  existing: TimeEntry[],
): string | null {
  if (!canLogTime(input.date, today)) {
    return "You can only add time to today or an earlier day.";
  }
  if (!input.start || !input.end) {
    return "Choose a start time and an end time.";
  }
  if (toMinutes(input.end) <= toMinutes(input.start)) {
    return "The end time must be after the start time.";
  }
  if (!input.projectId) {
    return "Choose a project.";
  }
  if (input.note.trim() === "") {
    return "Add a short note about what you worked on.";
  }

  const overlaps = existing.some(
    (entry) =>
      entry.date === input.date &&
      toMinutes(input.start) < toMinutes(entry.end) &&
      toMinutes(entry.start) < toMinutes(input.end),
  );
  if (overlaps) {
    return "This time overlaps time already in your report.";
  }

  return null;
}
