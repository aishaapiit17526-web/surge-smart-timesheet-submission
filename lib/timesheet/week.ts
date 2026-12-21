/*
 * Plain helpers for the My timesheet page: dates, hours and calendar maths.
 * No React and no database, so they are easy to unit-test.
 *
 * Dates are "YYYY-MM-DD" strings and times are "HH:MM" (24-hour) strings.
 * Keeping them as strings avoids time-zone surprises: "2026-12-16" is the
 * same day for everyone.
 */

import type { WeekApproval } from "@/server/timesheet-approvals/queries";

/** Everyone at Surge works in Sri Lanka time */
export const TIME_ZONE = "Asia/Colombo";

/** First and last hour shown on the calendar */
export const DAY_START_HOUR = 9;
export const DAY_END_HOUR = 17;

/** Hours expected in a normal week. More than this is overtime. */
export const WEEKLY_TARGET_HOURS = 40;
/** Fixed lunch break for all stakeholders. No time can be logged inside it. */
export const BREAK_START = "12:30";
export const BREAK_END = "13:30";
/** The break is paid, so it counts towards the day (7 h logged + 1 h break = 8 h). */
export const BREAK_HOURS = 1;

/**
 * Where an entry came from. Same values as EntrySource in
 * prisma/schema.prisma. MANUAL means typed in by the person, CALENDAR filled
 * in from their calendar.
 */
export type EntrySource = "MANUAL" | "JIRA" | "GITHUB" | "OUTLOOK" | "CALENDAR";

/** Time already in the time report */
export interface TimeEntry {
  id: string;
  date: string;
  start: string;
  end: string;
  /** What the time was for, e.g. "EduTrack login page" */
  title: string;
  /** Extra details. Optional for MANUAL entries, required for the others. */
  note: string;
  source: EntrySource;
  /** The project the time was for; null or missing = internal work */
  projectId?: string | null;
  projectName?: string | null;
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
  /** Review progress once submitted (server/timesheet-approvals) */
  approval?: WeekApproval | null;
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

/** True for a real "YYYY-MM-DD" date. Used to check input from the browser. */
export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  // "2026-02-31" has the right shape but isn't a real day
  return parseDate(value).toISOString().slice(0, 10) === value;
}

/** True for a "HH:MM" 24-hour time, e.g. "09:30" */
export function isValidTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** The Monday of the week a date is in: "2026-12-17" (Thu) -> "2026-12-14" */
export function mondayOf(date: string): string {
  const weekday = parseDate(date).getUTCDay(); // 0 = Sunday
  return addDays(date, weekday === 0 ? -6 : 1 - weekday);
}

/** "2026-12-11" -> "Fri 11 Dec" */
export function shortDate(date: string): string {
  const { weekday, day, month } = dateParts(date);
  return `${weekday} ${day} ${month}`;
}

/**
 * Today's date and the time now in a time zone, as our "YYYY-MM-DD" and
 * "HH:MM" strings. The server runs in UTC, so we can't just use new Date().
 */
export function localDateTime(
  timeZone: string,
  at: Date,
): { today: string; now: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const part = (type: string) =>
    parts.find((item) => item.type === type)?.value ?? "";

  return {
    today: `${part("year")}-${part("month")}-${part("day")}`,
    now: `${part("hour")}:${part("minute")}`,
  };
}

/** "09:30" -> 570 (minutes after midnight) */
export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** True if the time from start to end touches the break */
export function overlapsBreak(start: string, end: string): boolean {
  return (
    toMinutes(start) < toMinutes(BREAK_END) &&
    toMinutes(BREAK_START) < toMinutes(end)
  );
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

/**
 * Clock time worked on one date. Entries can overlap (two projects at the
 * same time), so overlapping time is only counted once: 10:00-11:00 on two
 * entries is 1 hour of the day, not 2.
 */
export function workedHoursOnDate(entries: TimeEntry[], date: string): number {
  const ranges = entries
    .filter((entry) => entry.date === date)
    .map((entry) => [toMinutes(entry.start), toMinutes(entry.end)])
    .sort((a, b) => a[0] - b[0]);

  let total = 0;
  let rangeStart = 0;
  let rangeEnd = 0;
  for (const [start, end] of ranges) {
    if (start > rangeEnd) {
      // A gap: count the range we had and start a new one
      total += rangeEnd - rangeStart;
      rangeStart = start;
      rangeEnd = end;
    } else {
      // Overlaps or touches the range we had: stretch it
      rangeEnd = Math.max(rangeEnd, end);
    }
  }
  total += rangeEnd - rangeStart;
  return total / 60;
}

/** Hours on one date, including the paid break if any time was logged */
export function hoursOnDate(entries: TimeEntry[], date: string): number {
  const worked = workedHoursOnDate(entries, date);
  return worked > 0 ? worked + BREAK_HOURS : 0;
}

/** Week total: each day's hours (with its paid break), added up */
export function reportedHours(entries: TimeEntry[]): number {
  const dates = new Set(entries.map((entry) => entry.date));
  let total = 0;
  for (const date of dates) total += hoursOnDate(entries, date);
  return total;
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

/**
 * Whether someone's timesheets are approved by anyone. The head of their
 * department approves them, so Department Heads (who would approve their
 * own) and people in a department with no head have nobody: they still
 * submit, but their weeks stay SUBMITTED.
 */
export function hasTimesheetApprover(
  employeeId: string,
  departmentHeadId: string | null,
): boolean {
  return departmentHeadId !== null && departmentHeadId !== employeeId;
}

/**
 * The words shown for a week's status, worked out from what is saved in the
 * database. Dates are "YYYY-MM-DD" in Sri Lanka time, or null.
 */
export function weekStatusText(week: {
  status: TimesheetStatus;
  isCurrentWeek: boolean;
  /** False for Department Heads and HR: nobody approves their weeks */
  hasApprover: boolean;
  submittedOn: string | null;
  decidedBy: string | null;
  decidedOn: string | null;
  comment: string | null;
}): { statusLabel: string; submittedNote: string; decisionNote: string } {
  const submittedNote = week.submittedOn
    ? `Submitted ${shortDate(week.submittedOn)}`
    : "Not submitted yet";
  const by = week.decidedBy ? ` · ${week.decidedBy}` : "";
  const comment = week.comment ?? "";

  switch (week.status) {
    case "DRAFT":
      return {
        statusLabel: week.isCurrentWeek ? "Draft" : "Not submitted",
        submittedNote,
        decisionNote: "",
      };
    case "SUBMITTED":
      return {
        statusLabel: week.hasApprover
          ? "Submitted · waiting for approval"
          : "Submitted",
        submittedNote,
        decisionNote: "",
      };
    case "APPROVED": {
      const approvedOn = week.decidedOn
        ? `Approved on ${shortDate(week.decidedOn)}.`
        : "Approved.";
      return {
        statusLabel: `Approved${by}`,
        submittedNote,
        decisionNote: comment ? `${approvedOn} ${comment}` : approvedOn,
      };
    }
    case "REJECTED":
      return {
        statusLabel: `Sent back${by}`,
        submittedNote,
        decisionNote: comment,
      };
  }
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

/**
 * The time a free hour on the calendar fills in. Hours that touch the break
 * are cut short: 12:00 gives 12:00-12:30 and 13:00 gives 13:30-14:00.
 * Returns null when the whole hour is inside the break.
 */
export function slotTimes(hour: number): { start: string; end: string } | null {
  let start = hour * 60;
  let end = start + 60;
  const breakStart = toMinutes(BREAK_START);
  const breakEnd = toMinutes(BREAK_END);

  if (start < breakEnd && breakStart < end) {
    if (start < breakStart) end = breakStart;
    else start = breakEnd;
  }
  if (end <= start) return null;
  return { start: fromMinutes(start), end: fromMinutes(end) };
}

/**
 * Side-by-side layout for overlapping entries. Entries that overlap share a
 * group; each gets a lane (0, 1, ...) and the number of lanes in its group,
 * so the calendar can draw it at width 1/lanes, moved over by lane/lanes.
 */
export function layoutLanes(
  entries: TimeEntry[],
): Record<string, { lane: number; lanes: number }> {
  const result: Record<string, { lane: number; lanes: number }> = {};
  const sorted = [...entries].sort(
    (a, b) =>
      a.date.localeCompare(b.date) || toMinutes(a.start) - toMinutes(b.start),
  );

  let group: TimeEntry[] = [];
  let laneEnds: number[] = [];
  let groupDate = "";
  let groupEnd = 0;

  function closeGroup() {
    for (const entry of group) result[entry.id].lanes = laneEnds.length;
    group = [];
    laneEnds = [];
  }

  for (const entry of sorted) {
    const start = toMinutes(entry.start);
    const end = toMinutes(entry.end);

    if (entry.date !== groupDate || start >= groupEnd) {
      closeGroup();
      groupDate = entry.date;
      groupEnd = end;
    } else {
      groupEnd = Math.max(groupEnd, end);
    }

    // The first lane that is free by this entry's start, or a new lane
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(end);
    } else {
      laneEnds[lane] = end;
    }

    result[entry.id] = { lane, lanes: 1 };
    group.push(entry);
  }
  closeGroup();

  return result;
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
  title: string;
  note: string;
  source: EntrySource;
  /** One of the person's projects, or null/missing for internal work */
  projectId?: string | null;
  /** For time from a Jira issue: its key, e.g. "EDU-12" */
  issueKey?: string;
}

/**
 * Checks a new entry before it is added. Returns an error message for the
 * person, or null when it is fine. Entries may overlap each other (someone
 * can work on two projects at once), but never the break.
 */
export function checkNewEntry(
  input: NewEntryInput,
  today: string,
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
  if (overlapsBreak(input.start, input.end)) {
    return `${BREAK_START}–${BREAK_END} is the break for everyone. Log your time before or after it.`;
  }
  if (input.title.trim() === "") {
    return "Add a title for this time.";
  }
  // Time brought in from a connector (Outlook, Jira, GitHub) needs a note
  // saying what the person actually did
  if (input.source !== "MANUAL" && input.note.trim() === "") {
    return "Add a note about what you did. It's needed for time from a connected tool.";
  }

  return null;
}
