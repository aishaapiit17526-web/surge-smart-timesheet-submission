/*
 * Rules for the timesheet grid: rows are tasks (or internal categories),
 * columns are Monday to Friday, and each cell holds the hours for that task
 * on that day. Plain functions with no React and no database, so the
 * browser, the server and the tests all use the same rules.
 */

import { APPROVAL_RULES } from "./approval-rules";

/** Hours go up and down in 15-minute steps */
export const HOUR_STEP = 0.25;
/** No day can hold more than this many hours in total, across all rows */
export const MAX_DAY_HOURS = 12;
/**
 * A normal working day: 7 hours of work, not counting the 1-hour break.
 * A non-working day (holiday) takes this much off the week's target.
 */
export const STANDARD_DAY_HOURS = 7;
/**
 * A normal working week (5 x 7 hours). Overtime is only the hours above the
 * week's target, never a single long day. A week with fewer hours can still
 * be submitted.
 */
export const STANDARD_WEEK_HOURS = 35;
/**
 * A day with more than this many hours gets a neutral "Long day" note (not
 * overtime). The same limit the approvals screens use.
 */
export const LONG_DAY_HOURS = APPROVAL_RULES.longDayHours;
/** Longest note on part of the hours */
export const MAX_NOTE_LENGTH = 500;
/** Most notes one cell can have */
export const MAX_NOTES_PER_CELL = 12;

/** Same values as InternalCategory in prisma/schema.prisma */
export type InternalCategory =
  | "MEETING"
  | "TRAINING"
  | "RESEARCH"
  | "DOCUMENTATION"
  | "ADMIN"
  | "OTHER";

/**
 * Every category, with its row name and the short line under it. Admin is
 * no longer offered (Other covers it), but weeks that already have Admin
 * hours still show them. Research and Documentation show when the calendar
 * filled them in.
 */
export const ALL_CATEGORIES: {
  value: InternalCategory;
  label: string;
  hint: string;
}[] = [
  { value: "MEETING", label: "Meeting", hint: "Stand-ups, planning and reviews" },
  { value: "TRAINING", label: "Training", hint: "Courses and learning" },
  { value: "RESEARCH", label: "Research", hint: "Finding things out" },
  { value: "DOCUMENTATION", label: "Documentation", hint: "Writing things down" },
  { value: "ADMIN", label: "Admin", hint: "Email, HR and company tasks" },
  { value: "OTHER", label: "Other", hint: "Add a note describing the work" },
];

/** The rows offered for new time, in the order they are shown */
export const INTERNAL_CATEGORIES = ALL_CATEGORIES.filter(
  (category) => !["ADMIN", "RESEARCH", "DOCUMENTATION"].includes(category.value),
);

/** Any category, also the ones only shown when they have hours */
export function isInternalCategory(value: unknown): value is InternalCategory {
  return ALL_CATEGORIES.some((category) => category.value === value);
}

export function categoryLabel(category: InternalCategory): string {
  return (
    ALL_CATEGORIES.find((item) => item.value === category)?.label ?? category
  );
}

/** Rounds away floating-point dust: 0.1 + 0.2 -> 0.3 */
export function roundHours(hours: number): number {
  return Math.round(hours * 100) / 100;
}

/** True for 0, 0.25, 0.5 ... (a whole number of 15-minute steps) */
export function isQuarterHour(hours: number): boolean {
  return (
    Number.isFinite(hours) &&
    Math.abs(hours / HOUR_STEP - Math.round(hours / HOUR_STEP)) < 1e-9
  );
}

/** Keeps hours between 0 and the most a day can take, in 15-minute steps */
export function clampHours(hours: number, max: number = MAX_DAY_HOURS): number {
  const stepped = Math.round(hours / HOUR_STEP) * HOUR_STEP;
  return roundHours(Math.min(Math.max(stepped, 0), Math.max(max, 0)));
}

/** 6.25 -> "6 h 15 min", 0.5 -> "30 min", 8 -> "8 h" */
export function formatDuration(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** 6.25 -> "6.25", 8 -> "8" (what a grid cell shows) */
export function formatCellHours(hours: number): string {
  return String(roundHours(hours));
}

/** More than LONG_DAY_HOURS on one day: a neutral note, not overtime */
export function isLongDay(hours: number): boolean {
  return hours > LONG_DAY_HOURS + 1e-9;
}

/**
 * Overtime for the week: only the hours above the week's target (35, or
 * less in a week with non-working days). One long day in a short week is
 * not overtime.
 */
export function weekOvertime(
  dayTotals: number[],
  targetHours: number = STANDARD_WEEK_HOURS,
): number {
  const total = dayTotals.reduce((sum, hours) => sum + hours, 0);
  return roundHours(Math.max(total - targetHours, 0));
}

/** How many hours the week is short of its target, or 0 */
export function hoursShortOfTarget(total: number, targetHours: number): number {
  return roundHours(Math.max(targetHours - total, 0));
}

/** The most this cell can hold without its day going over the limit */
export function maxCellHours(otherHoursThatDay: number): number {
  return clampHours(MAX_DAY_HOURS - otherHoursThatDay, MAX_DAY_HOURS);
}

export interface CellNote {
  hours: number;
  text: string;
  /** The calendar commitment these hours came from, if any (kept on save) */
  commitmentId?: string | null;
}

export interface CellInput {
  hours: number;
  notes: CellNote[];
}

/**
 * Checks a cell before it is saved. `otherHoursThatDay` is the hours in all
 * the other rows on the same day. Returns a message for the person, or null
 * when it is fine.
 */
export function checkCell(
  input: CellInput,
  otherHoursThatDay: number,
): string | null {
  const { hours, notes } = input;
  if (!Number.isFinite(hours) || hours < 0) {
    return "Enter the hours as a number, for example 1.5.";
  }
  if (!isQuarterHour(hours)) {
    return "Hours go in 15-minute steps, for example 1.25 or 1.5.";
  }
  if (hours > MAX_DAY_HOURS) {
    return `A day can't have more than ${MAX_DAY_HOURS} hours.`;
  }
  if (roundHours(otherHoursThatDay + hours) > MAX_DAY_HOURS) {
    const left = maxCellHours(otherHoursThatDay);
    return left === 0
      ? `This day already has ${MAX_DAY_HOURS} hours, the most a day can have.`
      : `A day can't have more than ${MAX_DAY_HOURS} hours. This task can have at most ${formatDuration(left)} on this day.`;
  }
  if (notes.length > MAX_NOTES_PER_CELL) {
    return `Use at most ${MAX_NOTES_PER_CELL} notes for one day.`;
  }
  if (hours === 0 && notes.some((note) => note.text.trim() !== "")) {
    return "Add some hours before adding notes.";
  }
  let noted = 0;
  for (const note of notes) {
    if (note.text.trim() === "") return "A note can't be empty. Remove it, or write what you did.";
    if (note.text.length > MAX_NOTE_LENGTH) {
      return `Keep each note under ${MAX_NOTE_LENGTH} characters.`;
    }
    if (!(note.hours > 0) || !isQuarterHour(note.hours)) {
      return "Each note needs its hours, in 15-minute steps.";
    }
    noted += note.hours;
  }
  if (roundHours(noted) > roundHours(hours)) {
    return `The notes add up to ${formatDuration(noted)}, more than the ${formatDuration(hours)} logged.`;
  }
  return null;
}

/** The notes as one line of text, kept on the entry for reviewers and audits */
export function notesSummary(notes: CellNote[]): string {
  return notes
    .map((note) => `${formatDuration(note.hours)}: ${note.text.trim()}`)
    .join("; ");
}

// ---------------------------------------------------------------------------
// The shape the My timesheet screen gets from the server (lib/timesheet/load-grid.ts)
// ---------------------------------------------------------------------------

/** Which row a cell belongs to: a project task, or an internal category */
export type RowRef =
  | { taskId: string; category?: undefined }
  | { category: InternalCategory; taskId?: undefined };

export interface GridCell {
  date: string;
  /** The saved entry, or null for an empty cell */
  entryId: string | null;
  hours: number;
  notes: CellNote[];
  /** Set when a reviewer sent this cell back and it hasn't been resubmitted */
  returned: { reason: string; by: string } | null;
  /**
   * Set when the calendar filled the cell in: the hours it gave, and whether
   * the person changed them since
   */
  calendar?: { hours: number; edited: boolean } | null;
}

/** Same values as TaskSource in prisma/schema.prisma */
export type TaskSource = "JIRA" | "MANUAL" | "CALENDAR";

export interface GridRow {
  /** "task:<id>", "cat:MEETING" or "old:<n>" */
  id: string;
  /** null for old calendar entries, which can't be changed on the grid */
  ref: RowRef | null;
  /** Where a task came from; null for internal categories and old entries */
  source: TaskSource | null;
  /** The Jira issue key, e.g. "EDU-1", or null */
  key: string | null;
  title: string;
  /** e.g. "Jira · In Progress" or "Stand-ups, planning, reviews" */
  sub: string;
  /** Monday to Friday */
  cells: GridCell[];
}

export interface GridGroup {
  id: string;
  name: string;
  /** e.g. "EDU · tasks from Jira" or "not a project task" */
  sub: string;
  rows: GridRow[];
}

/**
 * What can be done with a week:
 * edit = draft or sent back as a whole; corrections = in review, only the
 * cells a reviewer sent back can change; readonly = submitted or approved;
 * upcoming = hasn't started yet.
 */
export type GridMode = "edit" | "corrections" | "readonly" | "upcoming";

/** The short status shown on the week picker's chips */
export type WeekChip =
  | "Upcoming"
  | "Draft"
  | "Pending Approval"
  | "Returned"
  | "Approved";

export interface GridWeek {
  weekStart: string;
  timesheetId: string | null;
  submissionVersion: number;
  /** Submitted, and no reviewer has acted yet: it can still be taken back */
  canRecall: boolean;
  mode: GridMode;
  chip: WeekChip;
  /** e.g. "Submitted Fri 11 Dec", "Approved by Ruwan Perera", "Next week" */
  sub: string;
  /** Longer status, e.g. "Waiting on Tharushi (Project Manager, EduTrack)" */
  statusDetail: string;
  groups: GridGroup[];
  /** Why the week (or some of its cells) came back, one per reviewer note */
  returnNotes: { by: string; reason: string }[];
  /** Expected hours: 40, less 8 per weekday non-working day */
  targetHours: number;
  /** This week's non-working days (Mon-Fri), one per date */
  nonWorkingDays: { date: string; names: string[] }[];
}

/** A task that can be added as a row */
export interface TaskOption {
  taskId: string;
  key: string | null;
  title: string;
  projectId: string;
  projectName: string;
}

/** Hours of a cell that came from the person's calendar */
export function cellCalendarHours(cell: GridCell): number {
  if (cell.calendar) return Math.min(cell.hours, cell.calendar.hours);
  // Added as linked notes, before the calendar filled cells in by itself
  return roundHours(
    cell.notes.filter((note) => note.commitmentId).reduce((sum, note) => sum + note.hours, 0),
  );
}

/** Day totals (Mon-Fri) of a week's rows */
export function gridDayTotals(groups: GridGroup[]): number[] {
  const totals = [0, 0, 0, 0, 0];
  for (const group of groups) {
    for (const row of group.rows) {
      row.cells.forEach((cell, day) => {
        totals[day] = roundHours(totals[day] + cell.hours);
      });
    }
  }
  return totals;
}
