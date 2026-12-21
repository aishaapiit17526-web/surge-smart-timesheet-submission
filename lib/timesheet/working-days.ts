/*
 * Expected working days and weekly targets, shared by the Timesheet and the
 * Calendar (and later by Calendar-to-Timesheet suggestions). Plain functions
 * with no React and no database. Dates are "YYYY-MM-DD" calendar dates in
 * Sri Lanka, as everywhere in the Timesheet.
 *
 * A non-working day (public holiday, Poya day or company holiday) on a
 * weekday takes one standard day off the week's target. A date counts once,
 * however many non-working days fall on it, and weekends are never working
 * days, so a weekend holiday changes nothing. People can still log time on a
 * non-working day; those hours count like any other.
 */
import { STANDARD_DAY_HOURS, STANDARD_WEEK_HOURS } from "./grid";
import { weekDates } from "./week";

/** Same values as NonWorkingDayType in prisma/schema.prisma */
export type NonWorkingDayType = "PUBLIC" | "POYA" | "COMPANY";

export const NON_WORKING_DAY_TYPES: NonWorkingDayType[] = [
  "PUBLIC",
  "POYA",
  "COMPANY",
];

export const NON_WORKING_DAY_LABEL: Record<NonWorkingDayType, string> = {
  PUBLIC: "Public holiday",
  POYA: "Poya day",
  COMPANY: "Company holiday",
};

export interface NonWorkingDay {
  date: string;
  name: string;
  type: NonWorkingDayType;
}

/** Several entries on one date become one, with every name and type. */
export interface NonWorkingDate {
  date: string;
  names: string[];
  types: NonWorkingDayType[];
}

/** Saturday or Sunday */
export function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/** The dates (once each) that have a non-working day */
export function nonWorkingDateSet(
  days: Iterable<Pick<NonWorkingDay, "date">>,
): Set<string> {
  return new Set([...days].map((d) => d.date));
}

/** One entry per date, in date order (names in the order given, no repeats) */
export function groupByDate(days: NonWorkingDay[]): NonWorkingDate[] {
  const byDate = new Map<string, NonWorkingDate>();
  for (const d of days) {
    const entry = byDate.get(d.date) ?? { date: d.date, names: [], types: [] };
    if (!entry.names.includes(d.name)) entry.names.push(d.name);
    if (!entry.types.includes(d.type)) entry.types.push(d.type);
    byDate.set(d.date, entry);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** A weekday that is not a non-working day */
export function isExpectedWorkingDay(
  date: string,
  nonWorking: ReadonlySet<string>,
): boolean {
  return !isWeekend(date) && !nonWorking.has(date);
}

/** Monday to Friday of the week, without its non-working days */
export function expectedWorkingDays(
  weekStart: string,
  nonWorking: ReadonlySet<string>,
): string[] {
  return weekDates(weekStart).filter((date) =>
    isExpectedWorkingDay(date, nonWorking),
  );
}

/**
 * The week's target: 35 hours (7 a day, the break not counted), less 7 for
 * each weekday non-working day
 * (each date once), never below 0.
 */
export function weeklyTargetHours(
  weekStart: string,
  nonWorking: ReadonlySet<string>,
): number {
  const off = weekDates(weekStart).filter(
    (date) => !isWeekend(date) && nonWorking.has(date),
  ).length;
  return Math.max(0, STANDARD_WEEK_HOURS - off * STANDARD_DAY_HOURS);
}

/**
 * Whether a date may get automatic time suggestions (for example from
 * Calendar commitments). Non-working days and weekends never do; people can
 * still log time on them by hand.
 */
export function isSuggestionEligibleDate(
  date: string,
  nonWorking: ReadonlySet<string>,
): boolean {
  return isExpectedWorkingDay(date, nonWorking);
}
