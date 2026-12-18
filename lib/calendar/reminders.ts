/*
 * Reminder maths (pure, no database).
 * A reminder is an offset in minutes before the commitment's anchor:
 * the start time for timed commitments, 9:00 AM Colombo for all-day ones.
 */

import { allDayReferenceUtc, type DateKey } from "./time";

export const DEFAULT_REMINDER_MINUTES = 60;
export const MAX_REMINDER_DAYS = 30;

const MINUTE_MS = 60_000;

export interface ReminderDuration {
  days: number;
  hours: number;
  minutes: number;
}

/** The custom picker's starting value: 00 days, 01 hour, 00 minutes. */
export const DEFAULT_DURATION: ReminderDuration = {
  days: 0,
  hours: 1,
  minutes: 0,
};

export function isValidDuration(duration: ReminderDuration): boolean {
  const { days, hours, minutes } = duration;
  return (
    [days, hours, minutes].every(Number.isInteger) &&
    days >= 0 &&
    days <= MAX_REMINDER_DAYS &&
    hours >= 0 &&
    hours <= 23 &&
    minutes >= 0 &&
    minutes <= 59 &&
    durationToMinutes(duration) > 0
  );
}

export function durationToMinutes({
  days,
  hours,
  minutes,
}: ReminderDuration): number {
  return days * 1440 + hours * 60 + minutes;
}

export function minutesToDuration(total: number): ReminderDuration {
  return {
    days: Math.floor(total / 1440),
    hours: Math.floor((total % 1440) / 60),
    minutes: total % 60,
  };
}

/** "1 day 2 hours before", "1 hour before", "15 minutes before" */
export function describeOffset(totalMinutes: number): string {
  const { days, hours, minutes } = minutesToDuration(totalMinutes);
  const parts: string[] = [];
  if (days) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (minutes) parts.push(`${minutes} ${minutes === 1 ? "minute" : "minutes"}`);
  return `${parts.join(" ")} before`;
}

export interface ReminderTarget {
  allDay: boolean;
  /** UTC start instant (timed commitments) */
  start: Date;
  /** Colombo date (all-day commitments) */
  dateKey: DateKey;
}

/** The instant reminders count back from. */
export function reminderAnchor(target: ReminderTarget): Date {
  return target.allDay ? allDayReferenceUtc(target.dateKey) : target.start;
}

/** When a reminder with this offset fires. */
export function reminderFireAt(
  target: ReminderTarget,
  offsetMinutes: number,
): Date {
  return new Date(reminderAnchor(target).getTime() - offsetMinutes * MINUTE_MS);
}

export type ReminderProblem = "invalid" | "duplicate" | "in_past";

/**
 * Checks one new or edited reminder against the others in the same set
 * (shared set, or one employee's own set).
 */
export function checkReminder(
  offsetMinutes: number,
  otherOffsets: readonly number[],
  target: ReminderTarget,
  now: Date,
): ReminderProblem | null {
  if (!isValidDuration(minutesToDuration(offsetMinutes))) return "invalid";
  if (otherOffsets.includes(offsetMinutes)) return "duplicate";
  if (reminderFireAt(target, offsetMinutes).getTime() <= now.getTime()) {
    return "in_past";
  }
  return null;
}

/**
 * The delivery times for one participant: shared and individual reminders
 * that land on the same minute are sent once. Past times are dropped.
 */
export function participantFireTimes(
  target: ReminderTarget,
  sharedOffsets: readonly number[],
  ownOffsets: readonly number[],
  now: Date,
): Date[] {
  const times = new Set<number>();
  for (const offset of [...sharedOffsets, ...ownOffsets]) {
    const at = reminderFireAt(target, offset).getTime();
    if (at > now.getTime()) times.add(at);
  }
  return [...times].sort((a, b) => a - b).map((t) => new Date(t));
}

/** The quick choices offered by "+ Add reminder", in minutes before. */
export const QUICK_REMINDERS = [5, 10, 15, 30, 60, 180, 1440] as const;

export type ReminderUnit = "minutes" | "hours" | "days";
export const UNIT_MINUTES: Record<ReminderUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 1440,
};
const MAX_REMINDER_MINUTES = MAX_REMINDER_DAYS * 1440;

/** A custom amount and unit in minutes, or null if outside 1 minute to 30 days. */
export function customToMinutes(
  amount: number,
  unit: ReminderUnit,
): number | null {
  if (!Number.isInteger(amount) || amount < 1) return null;
  const total = amount * UNIT_MINUTES[unit];
  return total <= MAX_REMINDER_MINUTES ? total : null;
}

/** True while at least a 1-minute reminder would still be sent in the future. */
export function canScheduleReminders(
  target: ReminderTarget,
  now: Date,
): boolean {
  return reminderFireAt(target, 1).getTime() > now.getTime();
}

/**
 * Quick choices that would still fire in the future and aren't already set
 * (`taken` holds this set's offsets plus any it must not repeat).
 */
export function availableQuickReminders(
  target: ReminderTarget,
  taken: readonly number[],
  now: Date,
): number[] {
  return QUICK_REMINDERS.filter(
    (m) =>
      !taken.includes(m) && reminderFireAt(target, m).getTime() > now.getTime(),
  );
}
