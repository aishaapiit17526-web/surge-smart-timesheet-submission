/*
 * Calendar time on My timesheet: which of a person's calendar commitments in
 * a week can go on their timesheet, how many hours each is worth and which
 * row it goes to. The person always chooses what to add; nothing is added
 * for them. Plain functions with no React and no database, so the browser,
 * the server action and the tests use the same rules.
 *
 * The rules:
 * - Meetings and learning sessions count. A project meeting goes to the
 *   project's "Project meetings" row (its project manager reviews it); other
 *   meetings go to Meeting, learning to Training.
 * - Accepted (or organised) ones can be added; invitations not answered yet
 *   can be added too, but aren't picked by "Select all". Declined ones can't.
 * - Personal commitments stay private and are never added. Focus time is a
 *   hint only. Deadlines, reminders and leave aren't time spent.
 * - Only once it has ended. Hours are rounded to the nearest 15 minutes, at
 *   least 15 minutes. Overlapping meetings are counted once, in start order.
 *   An all-day commitment that reserves the whole day counts as a normal day.
 */

import { colomboDateKey, colomboMinutesOfDay } from "@/lib/calendar/time";
import type { CommitmentKind } from "@/lib/calendar/kinds";
import {
  HOUR_STEP,
  STANDARD_DAY_HOURS,
  categoryLabel,
  formatDuration,
  roundHours,
} from "./grid";
import { shortDate } from "./week";

export type CommitmentCategory = "COMPANY" | "DEPARTMENT" | "PROJECT" | "PERSONAL";
export type ParticipantStatus = "PENDING" | "ACCEPTED" | "DECLINED";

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
}

/** Hours already on the timesheet from a commitment */
export interface CalendarLink {
  commitmentId: string;
  scheduleVersion: number | null;
  hours: number;
  date: string;
  /** e.g. "Meeting" or "Project meetings" */
  rowLabel: string;
}

/** Where the hours go */
export type CalendarTarget =
  | { kind: "category"; category: "MEETING" | "TRAINING" }
  | {
      kind: "projectMeetings";
      projectId: string;
      projectName: string;
      /** The project's "Project meetings" task, or null until it's made */
      taskId: string | null;
    };

export type CalendarItemState =
  /** Accepted or organised, and over: can be added */
  | "ready"
  /** Invitation not answered yet, and over: can be added */
  | "pending"
  /** Already on the timesheet */
  | "added"
  /** Its time is already counted by an earlier, overlapping meeting */
  | "covered"
  /** Hasn't ended yet */
  | "future"
  | "declined"
  /** Focus time: logged on the task the person worked on */
  | "focus"
  /** Personal: private, never added */
  | "personal"
  /** Deadlines, reminders, leave and all-day items: not time spent */
  | "info";

export interface CalendarItem {
  id: string;
  title: string;
  category: CommitmentCategory;
  kind: CommitmentKind;
  /** Mon-Fri date it is shown on */
  date: string;
  /** Minutes after midnight in Colombo; all-day items span the whole day */
  startMinutes: number;
  endMinutes: number;
  allDay: boolean;
  /** "10:00–10:45" or "All day" */
  timeLabel: string;
  scopeName: string | null;
  myStatus: ParticipantStatus;
  /** Saved with the note, to notice if the meeting moves later */
  scheduleVersion: number;
  state: CalendarItemState;
  /** What adding it would put on the timesheet (0 when it can't be added) */
  hours: number;
  target: CalendarTarget | null;
  /** e.g. "Meeting", "Training" or "Project meetings · EduTrack" */
  targetLabel: string;
  /** One sentence about it, for the person */
  reason: string;
  /** Set when it is on the timesheet */
  added: { hours: number; date: string; rowLabel: string; moved: boolean } | null;
}

const DAY_MINUTES = 24 * 60;

/** "09:30" from minutes after midnight */
export function minutesLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Minutes -> hours in 15-minute steps, nearest step, at least 15 minutes */
export function minutesToHours(minutes: number): number {
  if (minutes <= 0) return 0;
  const steps = Math.max(1, Math.round(minutes / 60 / HOUR_STEP));
  return roundHours(steps * HOUR_STEP);
}

/** The text saved on the timesheet note, e.g. "Sprint planning · 09:30–10:30" */
export function calendarNoteText(item: Pick<CalendarItem, "title" | "timeLabel">): string {
  const text = `${item.title} · ${item.timeLabel}`;
  return text.length > 500 ? `${text.slice(0, 499)}…` : text;
}

/** The row label for a target */
export function targetLabel(target: CalendarTarget): string {
  return target.kind === "category"
    ? categoryLabel(target.category)
    : `Project meetings · ${target.projectName}`;
}

/** Can the person add it now? */
export function isAddable(item: CalendarItem): boolean {
  return item.state === "ready" || item.state === "pending";
}

/** Length of [start, end) not already in the merged, sorted intervals */
function uncoveredMinutes(start: number, end: number, taken: [number, number][]): number {
  let free = end - start;
  for (const [s, e] of taken) {
    const overlap = Math.min(end, e) - Math.max(start, s);
    if (overlap > 0) free -= overlap;
  }
  return Math.max(0, free);
}

function addInterval(taken: [number, number][], start: number, end: number) {
  taken.push([start, end]);
  taken.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [s, e] of taken) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  taken.splice(0, taken.length, ...merged);
}

/**
 * The person's calendar for one week (Mon-Fri), each item with what it
 * would add to the timesheet. Weekend items are left out.
 */
export function calendarWeek({
  weekDates,
  commitments,
  links,
  projects,
  calendarTasks,
  now,
}: {
  /** Monday to Friday */
  weekDates: string[];
  commitments: WeekCommitment[];
  links: CalendarLink[];
  /** Projects the person can log time to: id -> name */
  projects: Map<string, string>;
  /** Each project's "Project meetings" task: project id -> task id */
  calendarTasks: Map<string, string>;
  now: Date;
}): CalendarItem[] {
  const linkedHours = new Map<string, CalendarLink & { all: number }>();
  for (const link of links) {
    const found = linkedHours.get(link.commitmentId);
    if (found) found.all = roundHours(found.all + link.hours);
    else linkedHours.set(link.commitmentId, { ...link, all: link.hours });
  }

  const items: CalendarItem[] = [];
  for (const c of commitments) {
    const date = c.allDay ? c.localDate : colomboDateKey(c.start);
    if (!weekDates.includes(date)) continue;
    const startMinutes = c.allDay ? 0 : colomboMinutesOfDay(c.start);
    const endMinutes = c.allDay
      ? DAY_MINUTES
      : colomboDateKey(c.end) === date
        ? colomboMinutesOfDay(c.end)
        : DAY_MINUTES;
    const timeLabel = c.allDay
      ? "All day"
      : `${minutesLabel(startMinutes)}–${minutesLabel(endMinutes)}`;

    let target: CalendarTarget | null = null;
    if (c.category !== "PERSONAL") {
      if (c.kind === "LEARNING") {
        target = { kind: "category", category: "TRAINING" };
      } else if (c.kind === "MEETING") {
        const projectName =
          c.category === "PROJECT" && c.projectId ? projects.get(c.projectId) : undefined;
        target =
          projectName && c.projectId
            ? {
                kind: "projectMeetings",
                projectId: c.projectId,
                projectName,
                taskId: calendarTasks.get(c.projectId) ?? null,
              }
            : { kind: "category", category: "MEETING" };
      }
    }

    items.push({
      id: c.id,
      title: c.title,
      category: c.category,
      kind: c.kind,
      date,
      startMinutes,
      endMinutes: Math.max(endMinutes, startMinutes),
      allDay: c.allDay,
      timeLabel,
      scopeName: c.scopeName,
      myStatus: c.myStatus,
      scheduleVersion: c.scheduleVersion,
      state: "info",
      hours: 0,
      target,
      targetLabel: target ? targetLabel(target) : "",
      reason: "",
      added: null,
    });
  }

  const byId = new Map(commitments.map((c) => [c.id, c]));
  const nowDate = colomboDateKey(now);
  const nowMinutes = colomboMinutesOfDay(now);

  // Counted items take their time in start order, day by day. All-day ones
  // that reserve the day go first and take all of it.
  for (const date of weekDates) {
    const counted = items
      .filter((item) => {
        const c = byId.get(item.id)!;
        if (item.date !== date || !item.target || c.myStatus === "DECLINED") return false;
        return !item.allDay || c.reservesWholeDay;
      })
      .sort(
        (a, b) =>
          Number(b.allDay) - Number(a.allDay) ||
          a.startMinutes - b.startMinutes ||
          b.endMinutes - a.endMinutes ||
          a.id.localeCompare(b.id),
      );
    const taken: [number, number][] = [];
    const owners: CalendarItem[] = [];
    for (const item of counted) {
      if (item.allDay) {
        item.hours = taken.length === 0 ? STANDARD_DAY_HOURS : 0;
      } else {
        item.hours = minutesToHours(uncoveredMinutes(item.startMinutes, item.endMinutes, taken));
      }
      if (item.hours === 0) {
        const by = owners.find(
          (other) => other.startMinutes < item.endMinutes && item.startMinutes < other.endMinutes,
        );
        item.state = "covered";
        item.reason = by
          ? `Already counted: it overlaps ${by.title} (${by.timeLabel}).`
          : "Already counted by another meeting at the same time.";
      }
      addInterval(taken, item.startMinutes, item.endMinutes);
      owners.push(item);
    }
  }

  for (const item of items) {
    const c = byId.get(item.id)!;
    const link = linkedHours.get(item.id);
    if (link) {
      const moved = link.scheduleVersion !== null && link.scheduleVersion !== c.scheduleVersion;
      item.state = "added";
      item.added = { hours: link.all, date: link.date, rowLabel: link.rowLabel, moved };
      item.reason = moved
        ? `On your timesheet (${formatDuration(link.all)}, ${link.rowLabel}). The meeting time changed after you added it, so check the hours.`
        : `On your timesheet: ${formatDuration(link.all)} on ${link.rowLabel}, ${shortDate(link.date)}.`;
      continue;
    }
    if (c.category === "PERSONAL") {
      item.state = "personal";
      item.reason = "Personal commitments stay private and aren't added to your timesheet.";
      continue;
    }
    if (c.kind === "FOCUS") {
      item.state = "focus";
      item.reason = "Focus time isn't added for you. Log it on the task you worked on.";
      continue;
    }
    if (!item.target) {
      item.state = "info";
      item.reason =
        c.kind === "LEAVE"
          ? "Leave isn't logged on the timesheet."
          : c.kind === "DEADLINE"
            ? "A deadline isn't time spent, so it isn't added."
            : "A reminder isn't time spent, so it isn't added.";
      continue;
    }
    if (c.myStatus === "DECLINED") {
      item.state = "declined";
      item.reason = "You declined this, so it isn't added.";
      continue;
    }
    if (item.allDay && !c.reservesWholeDay) {
      item.state = "info";
      item.reason = "All-day items aren't added. Log the time you spent on it yourself.";
      continue;
    }
    if (item.state === "covered") continue;

    // Over once it has ended; an all-day one can be added on the day itself
    const isToday = item.date === nowDate;
    const over =
      item.date < nowDate || (isToday && (item.allDay || item.endMinutes <= nowMinutes));
    if (!over) {
      item.state = "future";
      item.reason =
        isToday
          ? `Later today. You can add it after it ends at ${minutesLabel(item.endMinutes)}.`
          : item.allDay
            ? `Not over yet. You can add it on ${shortDate(item.date)}.`
            : `Not over yet. You can add it on ${shortDate(item.date)} after ${minutesLabel(item.endMinutes)}.`;
      continue;
    }
    const duration = formatDuration(item.hours);
    if (c.myStatus === "PENDING" && !c.isOrganiser) {
      item.state = "pending";
      item.reason = `You haven't answered this invitation. Add its ${duration} only if you went.`;
    } else {
      item.state = "ready";
      item.reason = c.isOrganiser
        ? `You organised this. Add its ${duration} to ${item.targetLabel}?`
        : `You accepted this. Add its ${duration} to ${item.targetLabel}?`;
    }
  }

  return items.sort(
    (a, b) => a.date.localeCompare(b.date) || a.startMinutes - b.startMinutes || a.id.localeCompare(b.id),
  );
}
