/*
 * Calendar auto-fill on My timesheet: which of a person's calendar
 * activities count as work, which row they belong to and how many hours each
 * day gets. Plain functions with no React and no database, so the page, the
 * server (server/timesheet/calendar-time.ts) and the tests agree.
 *
 * The rules:
 * - Meetings, learning and focus time count once they have ended. A project's
 *   go to its "Project meetings" row (its project manager reviews it);
 *   otherwise meetings go to Meeting, learning to Training, focus to Other.
 * - Personal commitments count only when the person marked them as work, and
 *   never go to a project. Titles are never looked at.
 * - Not counted: declined, cancelled, not attended, taken off, leave,
 *   deadlines and reminders. An unanswered invitation and an all-day
 *   commitment wait until the person says they count.
 * - Time that overlaps is counted once. So is time already logged with a
 *   start and end time (entries from the old calendar). When the overlapping
 *   activities belong to different rows, the shared time waits for the person
 *   to choose.
 * - An activity that crosses midnight is split between its days (Colombo).
 * - Each cell's time is added up first and then rounded to the nearest 15
 *   minutes, at least 15 minutes.
 */

import { addDaysToKey, colomboDateKey, colomboDayBounds } from "@/lib/calendar/time";
import { isTimeSpent, type CommitmentKind } from "@/lib/calendar/kinds";
import {
  HOUR_STEP,
  MAX_DAY_HOURS,
  STANDARD_DAY_HOURS,
  categoryLabel,
  formatDuration,
  roundHours,
  type RowRef,
} from "./grid";
import { shortDate } from "./week";

export type CommitmentCategory = "COMPANY" | "DEPARTMENT" | "PROJECT" | "PERSONAL";
export type ParticipantStatus = "PENDING" | "ACCEPTED" | "DECLINED";
/** Same values as CalendarDecision in prisma/schema.prisma */
export type CalendarDecision = "AUTO" | "CONFIRMED" | "REMOVED" | "NOT_ATTENDED";

/** A commitment on the person's own calendar, as the loader reads it */
export interface WeekCommitment {
  id: string;
  title: string;
  category: CommitmentCategory;
  kind: CommitmentKind;
  start: Date;
  end: Date;
  allDay: boolean;
  reservesWholeDay: boolean;
  /** The Colombo date it is on ("YYYY-MM-DD"), used for all-day ones */
  localDate: string;
  projectId: string | null;
  /** Project or department name, e.g. "EduTrack Learning Portal" */
  scopeName: string | null;
  scheduleVersion: number;
  myStatus: ParticipantStatus;
  isOrganiser: boolean;
  cancelled: boolean;
  /** Personal ones: true = work, false = private, null = never asked */
  countsAsWork: boolean | null;
}

/** What the person decided earlier about a commitment on this week */
export interface SavedDecision {
  commitmentId: string;
  decision: CalendarDecision;
  overlapWins: string[];
  /** The commitment's scheduleVersion when they decided */
  scheduleVersion: number;
}

/** Where the hours go */
export type CalendarTarget =
  | { kind: "category"; category: "MEETING" | "TRAINING" | "OTHER" }
  | {
      kind: "projectMeetings";
      projectId: string;
      projectName: string;
      /** The project's "Project meetings" task, or null until it's made */
      taskId: string | null;
    };

export type CalendarItemState =
  /** On the timesheet (or its time overlaps one that is) */
  | "counted"
  /** Would count, but the person has to say they went */
  | "pending"
  /** All day: only counts, as a normal day, when the person says so */
  | "allDay"
  /** Hasn't ended yet */
  | "future"
  | "declined"
  | "cancelled"
  /** The person took it off the timesheet */
  | "removed"
  | "notAttended"
  /** Personal and marked private */
  | "private"
  /** Personal and never marked: treated as private */
  | "unclassified"
  /** Deadlines, reminders and leave: not time spent */
  | "info"
  /** The week is locked and this wasn't on it */
  | "notAdded";

export interface CalendarItem {
  /** Unique in the week: "<commitment id>:<part>" */
  key: string;
  /** The commitment; "" when it was deleted after the week was locked */
  id: string;
  part: number;
  title: string;
  category: CommitmentCategory;
  kind: CommitmentKind;
  /** The date it is shown on */
  date: string;
  /** Minutes after midnight in Colombo; all-day items span the whole day */
  startMinutes: number;
  endMinutes: number;
  allDay: boolean;
  /** "10:00–10:45" or "All day" */
  timeLabel: string;
  scopeName: string | null;
  myStatus: ParticipantStatus;
  startsAt: string;
  endsAt: string;
  scheduleVersion: number;
  state: CalendarItemState;
  /** Its own length, before overlaps */
  minutes: number;
  /** Counted on the timesheet for this activity */
  countedMinutes: number;
  /** Not counted here because another activity has the same time */
  overlapMinutes: number;
  /** Waiting for the person to choose between rows */
  contestedMinutes: number;
  target: CalendarTarget | null;
  /** e.g. "Meeting", "Training" or "Project meetings · EduTrack" */
  targetLabel: string;
  /** The grid cell it belongs to: "<row id>|<date>", or null */
  cellKey: string | null;
  /** Moved to another time after the person took it off or confirmed it */
  movedSince: boolean;
  /** One sentence about it, for the person */
  reason: string;
}

/** Time two or more activities of different rows share */
export interface OverlapChoice {
  date: string;
  minutes: number;
  /** "09:30–10:00" */
  timeLabel: string;
  /** The activities to choose from */
  options: { commitmentId: string; title: string; targetLabel: string }[];
}

/** What the calendar says one grid cell should hold */
export interface PlannedCell {
  /** "<target>|<date>" */
  key: string;
  date: string;
  target: CalendarTarget;
  minutes: number;
  hours: number;
  /** Where its first activity starts, for a steady order */
  firstStart: number;
}

export interface CalendarPlan {
  items: CalendarItem[];
  cells: PlannedCell[];
  overlaps: OverlapChoice[];
  /** Work on a Saturday or Sunday: the grid has no column for it */
  weekend: { title: string; date: string; minutes: number }[];
}

const DAY_MINUTES = 24 * 60;
const MINUTE_MS = 60_000;
/** When a confirmed all-day commitment is taken to start */
const ALL_DAY_START = 9 * 60;

/** "09:30" from minutes after midnight */
export function minutesLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = Math.floor(minutes % 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Minutes -> hours in 15-minute steps, nearest step, at least 15 minutes */
export function minutesToHours(minutes: number): number {
  if (minutes <= 0) return 0;
  const steps = Math.max(1, Math.round(minutes / 60 / HOUR_STEP));
  return roundHours(steps * HOUR_STEP);
}

/** 45 -> "45 min": the real length, not rounded to 15 minutes */
export function formatMinutes(minutes: number): string {
  return formatDuration(minutes / 60);
}

export function targetLabel(target: CalendarTarget): string {
  return target.kind === "category"
    ? categoryLabel(target.category)
    : `Project meetings · ${target.projectName}`;
}

export function targetKey(target: CalendarTarget): string {
  return target.kind === "category"
    ? `cat:${target.category}`
    : `project:${target.projectId}`;
}

/** The id of the grid row for a target, or null while the row doesn't exist */
function rowIdOf(target: CalendarTarget): string | null {
  if (target.kind === "category") return `cat:${target.category}`;
  return target.taskId ? `task:${target.taskId}` : null;
}

function targetFor(
  c: WeekCommitment,
  projects: Map<string, string>,
  calendarTasks: Map<string, string>,
): CalendarTarget | null {
  if (!isTimeSpent(c.kind)) return null;
  // Only a project commitment can go to a project, and only to one the
  // person can log time to
  const projectName =
    c.category === "PROJECT" && c.projectId && c.kind !== "LEARNING"
      ? projects.get(c.projectId)
      : undefined;
  if (projectName !== undefined && c.projectId) {
    return {
      kind: "projectMeetings",
      projectId: c.projectId,
      projectName,
      taskId: calendarTasks.get(c.projectId) ?? null,
    };
  }
  return {
    kind: "category",
    category: c.kind === "LEARNING" ? "TRAINING" : c.kind === "FOCUS" ? "OTHER" : "MEETING",
  };
}

/** Which state a commitment is in, before overlaps are looked at */
function stateOf(
  c: WeekCommitment,
  target: CalendarTarget | null,
  decision: CalendarDecision,
  now: Date,
): CalendarItemState {
  if (c.cancelled) return "cancelled";
  if (c.category === "PERSONAL" && c.countsAsWork !== true) {
    return c.countsAsWork === false ? "private" : "unclassified";
  }
  if (!target) return "info";
  if (c.allDay && !c.reservesWholeDay) return "info";
  if (c.myStatus === "DECLINED") return "declined";
  if (decision === "REMOVED") return "removed";
  if (decision === "NOT_ATTENDED") return "notAttended";
  if (c.end.getTime() > now.getTime()) return "future";
  if (decision !== "CONFIRMED") {
    if (c.allDay) return "allDay";
    if (c.myStatus === "PENDING" && !c.isOrganiser) return "pending";
  }
  return "counted";
}

/** The parts of a timed commitment, one per Colombo day it touches */
function splitByDay(start: Date, end: Date) {
  const parts: { date: string; startMinutes: number; endMinutes: number }[] = [];
  let date = colomboDateKey(start);
  while (true) {
    const day = colomboDayBounds(date);
    if (day.start.getTime() >= end.getTime()) break;
    const from = Math.max(start.getTime(), day.start.getTime());
    const to = Math.min(end.getTime(), day.end.getTime());
    parts.push({
      date,
      startMinutes: (from - day.start.getTime()) / MINUTE_MS,
      endMinutes: (to - day.start.getTime()) / MINUTE_MS,
    });
    date = addDaysToKey(date, 1);
  }
  return parts;
}

/**
 * The activity whose row gets time that several activities share, or null
 * when the person still has to choose. Within one row the earliest counts.
 */
function ownerOf(active: CalendarItem[], wins: Map<string, Set<string>>): CalendarItem | null {
  const rowOf = (item: CalendarItem) => targetKey(item.target!);
  if (active.every((item) => rowOf(item) === rowOf(active[0]))) return active[0];
  return (
    active.find((item) =>
      active.every((other) => rowOf(other) === rowOf(item) || wins.get(item.id)?.has(other.id)),
    ) ?? null
  );
}

/** What the person's calendar says about one week (Mon-Fri) */
export function planCalendarWeek({
  weekDates,
  commitments,
  decisions,
  projects,
  calendarTasks,
  logged = [],
  now,
}: {
  /** Monday to Friday */
  weekDates: string[];
  commitments: WeekCommitment[];
  decisions: SavedDecision[];
  /** Projects the person can log time to: id -> name */
  projects: Map<string, string>;
  /** Each project's "Project meetings" task: project id -> task id */
  calendarTasks: Map<string, string>;
  /** Time on the timesheet that has a start and end time */
  logged?: { date: string; startMinutes: number; endMinutes: number }[];
  now: Date;
}): CalendarPlan {
  const saved = new Map(decisions.map((d) => [d.commitmentId, d]));
  const wins = new Map(decisions.map((d) => [d.commitmentId, new Set(d.overlapWins)]));
  const weekend = [addDaysToKey(weekDates[4], 1), addDaysToKey(weekDates[4], 2)];

  const items: CalendarItem[] = [];
  const weekendWork: CalendarPlan["weekend"] = [];
  // Being given the same commitment twice must not count it twice
  for (const c of new Map(commitments.map((c) => [c.id, c])).values()) {
    const decision = saved.get(c.id);
    const target = targetFor(c, projects, calendarTasks);
    // "I went" was about the time it had then, so a moved one is asked again
    const stale =
      decision?.decision === "CONFIRMED" && decision.scheduleVersion !== c.scheduleVersion;
    const state = stateOf(c, target, stale ? "AUTO" : (decision?.decision ?? "AUTO"), now);
    const parts = c.allDay
      ? [{ date: c.localDate, startMinutes: 0, endMinutes: DAY_MINUTES }]
      : splitByDay(c.start, c.end);
    parts.forEach((part, index) => {
      const minutes = c.allDay
        ? STANDARD_DAY_HOURS * 60
        : part.endMinutes - part.startMinutes;
      if (weekend.includes(part.date) && state === "counted") {
        weekendWork.push({ title: c.title, date: part.date, minutes });
      }
      if (!weekDates.includes(part.date)) return;
      const rowId = target && rowIdOf(target);
      items.push({
        key: `${c.id}:${index}`,
        id: c.id,
        part: index,
        title: c.title,
        category: c.category,
        kind: c.kind,
        ...part,
        allDay: c.allDay,
        timeLabel: c.allDay
          ? "All day"
          : `${minutesLabel(part.startMinutes)}–${minutesLabel(part.endMinutes)}`,
        scopeName: c.scopeName,
        myStatus: c.myStatus,
        startsAt: c.start.toISOString(),
        endsAt: c.end.toISOString(),
        scheduleVersion: c.scheduleVersion,
        state,
        minutes,
        countedMinutes: 0,
        overlapMinutes: 0,
        contestedMinutes: 0,
        target,
        targetLabel: target ? targetLabel(target) : "",
        cellKey: rowId ? `${rowId}|${part.date}` : null,
        movedSince:
          decision !== undefined &&
          decision.decision !== "AUTO" &&
          decision.scheduleVersion !== c.scheduleVersion,
        reason: "",
      });
    });
  }
  items.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.startMinutes - b.startMinutes ||
      b.endMinutes - a.endMinutes ||
      a.id.localeCompare(b.id),
  );

  const cells = new Map<string, PlannedCell>();
  const overlaps: OverlapChoice[] = [];
  for (const date of weekDates) {
    const spans = items
      .filter((item) => item.date === date && item.state === "counted")
      .map((item) => ({
        item,
        start: item.allDay ? ALL_DAY_START : item.startMinutes,
        end: item.allDay ? ALL_DAY_START + item.minutes : item.endMinutes,
      }))
      .sort((a, b) => a.start - b.start || b.end - a.end || a.item.id.localeCompare(b.item.id));
    // Walk through the day in pieces in which the same activities are on
    const taken = logged.filter((time) => time.date === date);
    const edges = [
      ...new Set([
        ...spans.flatMap((s) => [s.start, s.end]),
        ...taken.flatMap((time) => [time.startMinutes, time.endMinutes]),
      ]),
    ].sort((a, b) => a - b);
    let open: { ids: string; end: number; choice: OverlapChoice; start: number } | null = null;
    for (let i = 0; i + 1 < edges.length; i++) {
      const [from, to] = [edges[i], edges[i + 1]];
      const active = spans
        .filter((s) => s.start <= from && s.end >= to)
        .map((s) => s.item);
      if (active.length === 0) continue;
      const length = to - from;
      if (taken.some((time) => time.startMinutes <= from && time.endMinutes >= to)) {
        for (const item of active) item.overlapMinutes += length;
        continue;
      }
      const owner = ownerOf(active, wins);
      if (owner) {
        owner.countedMinutes += length;
        for (const other of active) if (other !== owner) other.overlapMinutes += length;
        const key = `${targetKey(owner.target!)}|${date}`;
        const cell = cells.get(key);
        if (cell) cell.minutes += length;
        else {
          cells.set(key, { key, date, target: owner.target!, minutes: length, hours: 0, firstStart: from });
        }
        continue;
      }
      for (const item of active) item.contestedMinutes += length;
      const ids = active.map((item) => item.id).sort().join();
      if (open && open.ids === ids && open.end === from && open.choice.date === date) {
        open.end = to;
        open.choice.minutes += length;
        open.choice.timeLabel = `${minutesLabel(open.start)}–${minutesLabel(to)}`;
      } else {
        const choice: OverlapChoice = {
          date,
          minutes: length,
          timeLabel: `${minutesLabel(from)}–${minutesLabel(to)}`,
          options: active.map((item) => ({
            commitmentId: item.id,
            title: item.title,
            targetLabel: item.targetLabel,
          })),
        };
        overlaps.push(choice);
        open = { ids, start: from, end: to, choice };
      }
    }
  }
  for (const cell of cells.values()) cell.hours = minutesToHours(cell.minutes);
  for (const item of items) item.reason = reasonFor(item);

  return { items, cells: [...cells.values()], overlaps, weekend: weekendWork };
}

/** One sentence about an activity, for the person */
function reasonFor(item: CalendarItem): string {
  const moved = item.movedSince ? " Its time changed after you decided this." : "";
  switch (item.state) {
    case "counted": {
      const parts: string[] = [];
      if (item.countedMinutes > 0) {
        parts.push(`${formatMinutes(item.countedMinutes)} counted on ${item.targetLabel}.`);
      }
      if (item.overlapMinutes > 0) {
        parts.push(
          `${formatMinutes(item.overlapMinutes)} overlaps other time and is counted there.`,
        );
      }
      if (item.contestedMinutes > 0) {
        parts.push(
          `${formatMinutes(item.contestedMinutes)} overlaps an activity on another row. Choose which one it was.`,
        );
      }
      return parts.join(" ");
    }
    case "pending":
      return "You haven't answered this invitation, so it isn't counted. Add it if you went.";
    case "allDay":
      return `All-day items aren't counted for you. Add it as a normal day (${STANDARD_DAY_HOURS} h) if you worked on it.`;
    case "future":
      return "Not over yet. It's added after it ends.";
    case "declined":
      return "You declined this, so it isn't counted.";
    case "cancelled":
      return "This was cancelled, so it isn't counted.";
    case "removed":
      return `You took this off your timesheet. It's still on your calendar.${moved}`;
    case "notAttended":
      return `You marked this as not attended, so it isn't counted.${moved}`;
    case "private":
      return "Private, so it isn't counted. Only you can see it.";
    case "unclassified":
      return "Not marked as work, so it isn't counted. Only you can see it.";
    case "notAdded":
      return "Not on this timesheet.";
    case "info":
      return item.kind === "LEAVE"
        ? "Leave isn't logged on the timesheet."
        : item.kind === "DEADLINE"
          ? "A deadline isn't time spent, so it isn't counted."
          : item.kind === "REMINDER"
            ? "A reminder isn't time spent, so it isn't counted."
            : "An all-day note isn't time spent, so it isn't counted.";
  }
}

// ---------------------------------------------------------------------------
// The plan against what is saved
// ---------------------------------------------------------------------------

/** A saved grid cell, as far as auto-fill is concerned */
export interface SavedCell {
  entryId: string;
  /** The target it is for: "cat:MEETING", "project:<id>", or "task:<id>" */
  target: string;
  date: string;
  hours: number;
  /** Filled in from the calendar (EntrySource CALENDAR) */
  fromCalendar: boolean;
  /** Changed by the person since */
  edited: boolean;
  /** The calendar's hours when it was last filled in or reviewed */
  calendarHours: number | null;
  notedHours: number;
  noteCount: number;
}

/**
 * What auto-fill may do with one cell:
 * none = nothing changed; fill = nobody has touched it, so it follows the
 * calendar (0 h = it goes); review = the person's own hours or notes are in
 * it and the calendar changed, so they decide.
 */
export function cellOutcome(
  calendar: number,
  cell: SavedCell | null,
): "none" | "fill" | "review" {
  if (!cell) return calendar > 0 ? "fill" : "none";
  if (cell.fromCalendar && !cell.edited) {
    return cell.noteCount > 0 && calendar < cell.notedHours ? "review" : "fill";
  }
  return calendar === (cell.calendarHours ?? 0) ? "none" : "review";
}

/**
 * The hours a reviewed cell gets when the person takes the calendar's
 * change. Hours they added on top of the calendar's stay.
 */
export function hoursAfterReview(calendar: number, cell: SavedCell): number {
  const before = cell.calendarHours ?? 0;
  if (cell.fromCalendar && cell.hours <= before) return calendar;
  return roundHours(Math.max(0, cell.hours + calendar - before));
}

/** A quarter hour at a time, never above the limit */
const floorToStep = (hours: number) =>
  roundHours(Math.max(0, Math.floor((hours + 1e-9) / HOUR_STEP) * HOUR_STEP));

/**
 * Shares out what is left of a 12-hour day among the cells auto-fill looks
 * after. Hours that are already there keep their place; then the rest is
 * added in the order the activities start. What doesn't fit is `held`.
 */
export function fitDay<T extends { key: string; hours: number; firstStart: number }>(
  cells: T[],
  /** What each cell holds now */
  current: (cell: T) => number,
  /** Hours on that day that auto-fill doesn't look after */
  otherHours: number,
): { cell: T; hours: number; held: number }[] {
  let left = floorToStep(MAX_DAY_HOURS - otherHours);
  const placed = [...cells]
    .sort((a, b) => a.firstStart - b.firstStart || a.key.localeCompare(b.key))
    .map((cell) => {
      const hours = Math.min(cell.hours, current(cell), left);
      left = roundHours(left - hours);
      return { cell, hours, held: 0 };
    });
  for (const item of placed) {
    const more = Math.min(roundHours(item.cell.hours - item.hours), left);
    left = roundHours(left - more);
    item.hours = roundHours(item.hours + more);
    item.held = roundHours(item.cell.hours - item.hours);
  }
  return placed;
}

/** A cell the person should look at because the calendar changed */
export interface CellReview {
  /** "<row id>|<date>" */
  cellKey: string;
  date: string;
  row: RowRef;
  rowLabel: string;
  hours: number;
  /** The calendar's hours before and now */
  before: number;
  calendar: number;
  /** The cell's hours if they take the change */
  after: number;
  /** The person filled it in by hand, not auto-fill */
  manual: boolean;
}

export function reviewText(review: CellReview): string {
  const where = `${review.rowLabel}, ${shortDate(review.date)}`;
  if (review.manual && review.before === 0) {
    return `${where}: your calendar has ${formatDuration(review.calendar)} here too. You entered ${formatDuration(review.hours)} yourself, so nothing was added.`;
  }
  return `${where}: the calendar changed from ${formatDuration(review.before)} to ${formatDuration(review.calendar)}. Your ${formatDuration(review.hours)} was kept.`;
}

/** Everything the page shows about one week's calendar time */
export interface CalendarWeekView {
  items: CalendarItem[];
  /** Activities on the timesheet, and the hours they filled in */
  added: { activities: number; hours: number };
  /** Calendar cells whose hours the person changed */
  adjusted: number;
  reviews: CellReview[];
  overlaps: OverlapChoice[];
  /** Hours that didn't fit in a 12-hour day */
  held: { date: string; hours: number; rowLabel: string }[];
  weekend: CalendarPlan["weekend"];
}

/** How many things on the week are waiting for the person */
export function openQuestions(view: CalendarWeekView): number {
  return view.reviews.length + view.overlaps.length + view.held.length;
}

/** "6 calendar activities added • 4 h 30 min" */
export function addedSummary(added: CalendarWeekView["added"]): string {
  return `${added.activities} calendar ${added.activities === 1 ? "activity" : "activities"} added • ${formatDuration(added.hours)}`;
}
