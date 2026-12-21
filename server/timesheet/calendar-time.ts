/*
 * Calendar auto-fill: keeps a week of someone's timesheet in step with their
 * calendar, and saves what they decide about it (the Server Actions in
 * app/(app)/timesheet/actions.ts call these with the signed-in person).
 * Server only. The rules are in lib/timesheet/calendar-autofill.ts.
 *
 * Every change runs in one transaction under the timesheet's lock, which
 * submitting and saving a cell take too, and works everything out again from
 * the database. Running it twice, or twice at once, gives the same result.
 * Only drafts and weeks sent back as a whole are ever changed.
 */
import type { Prisma } from "@/generated/prisma/client";
import type { WorkCategory } from "@/lib/calendar/kinds";
import { prisma } from "@/lib/prisma";
import {
  PROJECT_WORK_TITLE,
  cellOutcome,
  hoursAfterReview,
  targetKey,
  targetLabel,
  type CalendarDecision,
  type CalendarItem,
  type CalendarTarget,
} from "@/lib/timesheet/calendar-autofill";
import {
  checkCell,
  formatDuration,
  isInternalCategory,
  notesSummary,
  roundHours,
  type RowRef,
} from "@/lib/timesheet/grid";
import {
  calendarOwner,
  dayHours,
  fillCells,
  readCalendarWeeks,
  type CalendarEmployee,
  type CalendarOwner,
  type CalendarWeekState,
} from "@/lib/timesheet/load-calendar-week";
import { PAST_WEEKS } from "@/lib/timesheet/load-grid";
import {
  TIME_ZONE,
  addDays,
  isValidDate,
  isWeekEditable,
  localDateTime,
  mondayOf,
  weekDates,
} from "@/lib/timesheet/week";
import { STALE } from "@/server/timesheet-approvals/workflow";
import { lockWeek } from "./lock-week";

type Tx = Prisma.TransactionClient;
export type CalendarTimeResult = { ok: true } | { ok: false; error: string };

const INVALID: CalendarTimeResult = {
  ok: false,
  error: "Something in this request isn't valid. Please reload the page and try again.",
};
const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

class CalendarTimeError extends Error {}

const toDbDate = (date: string) => new Date(`${date}T00:00:00Z`);
const toDateString = (date: Date) => date.toISOString().slice(0, 10);
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;

/** A Monday of a week My timesheet shows, up to this one */
function isOpenWeek(value: unknown, now: Date): value is string {
  if (!isValidDate(value) || mondayOf(value) !== value) return false;
  const current = mondayOf(localDateTime(TIME_ZONE, now).today);
  return value <= current && value >= addDays(current, -7 * PAST_WEEKS);
}

// ---------------------------------------------------------------------------
// Working out what to write
// ---------------------------------------------------------------------------

/** What an activity's row should hold, apart from what the person decided */
function wantedRow(item: CalendarItem, entryId: string | null) {
  const counted = item.state === "counted";
  return {
    date: item.date,
    entryId: counted ? entryId : null,
    countedMinutes: counted ? Math.round(item.countedMinutes) : 0,
    overlapMinutes: counted ? Math.round(item.overlapMinutes) : 0,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
  };
}

const cellKey = (cell: { target: string; date: string }) => `${cell.target}|${cell.date}`;
const itemCellKey = (item: CalendarItem) =>
  item.target ? `${targetKey(item.target)}|${item.date}` : null;

/** The writes that bring a week in step with the calendar; all empty = in step */
function workOut(state: CalendarWeekState) {
  const { placed, gone, saved } = fillCells(state);
  const calendar = new Map(state.plan.cells.map((cell) => [cell.key, cell.hours]));

  // Weeks from before auto-fill: hours added with "Add to timesheet" are
  // taken as they are, so nothing is counted a second time. When the calendar
  // says something else by now, the person is asked.
  const adopt = state.cells.flatMap((cell) => {
    if (cell.fromCalendar || cell.calendarHours !== null || cell.linkedNotes.length === 0) return [];
    const here = state.plan.items
      .filter((item) => item.state === "counted" && itemCellKey(item) === cellKey(cell))
      .map((item) => item.id);
    const same =
      here.every((id) => cell.linkedNotes.includes(id)) &&
      cell.linkedNotes.every((id) => here.includes(id));
    return [{ cell, hours: same ? (calendar.get(cellKey(cell)) ?? 0) : cell.linkedHours }];
  });

  const entries = placed.filter(({ cell, hours }) => {
    const now = saved.get(cell.key);
    return now ? now.hours !== hours || now.calendarHours !== cell.hours : hours > 0;
  });

  const existing = new Map(
    (state.sheet?.calendarItems ?? [])
      .filter((row) => row.commitmentId)
      .map((row) => [`${row.commitmentId}:${row.part}`, row]),
  );
  const removeRows: string[] = [];
  const rows = state.plan.items.flatMap((item) => {
    const row = existing.get(item.key);
    existing.delete(item.key);
    const keep = row && (row.decision !== "AUTO" || row.overlapWins.length > 0);
    if (item.state !== "counted" && !keep) {
      if (row) removeRows.push(row.id);
      return [];
    }
    const key = itemCellKey(item);
    const entryId = key && item.state === "counted" ? (saved.get(key)?.entryId ?? null) : null;
    // New cells get their entry's id when they are written
    const isNew = item.state === "counted" && !entryId && entries.some((e) => e.cell.key === key);
    const want = wantedRow(item, entryId);
    const same =
      row &&
      !isNew &&
      row.entryId === want.entryId &&
      row.countedMinutes === want.countedMinutes &&
      row.overlapMinutes === want.overlapMinutes &&
      toDateString(row.date) === want.date &&
      row.startsAt.toISOString() === want.startsAt &&
      row.endsAt.toISOString() === want.endsAt &&
      (row.decision !== "AUTO" || row.scheduleVersion === item.scheduleVersion);
    return same ? [] : [{ item, row, want, key }];
  });
  // Moved to another week, or no longer on the person's calendar
  const left = (state.sheet?.calendarItems ?? []).filter((row) =>
    row.commitmentId ? existing.has(`${row.commitmentId}:${row.part}`) : true,
  );
  removeRows.push(
    ...left
      .filter((row) => !row.commitmentId || (row.decision === "AUTO" && row.overlapWins.length === 0))
      .map((row) => row.id),
  );
  const releaseRows = left
    .filter((row) => !removeRows.includes(row.id) && (row.entryId || row.countedMinutes > 0))
    .map((row) => row.id);

  return { adopt, entries, gone, saved, rows, removeRows, releaseRows };
}

function isInStep(work: ReturnType<typeof workOut>): boolean {
  return (
    work.adopt.length +
      work.entries.length +
      work.gone.length +
      work.rows.length +
      work.removeRows.length +
      work.releaseRows.length ===
    0
  );
}

// ---------------------------------------------------------------------------
// Writing it
// ---------------------------------------------------------------------------

/** The project's task for this kind of work, made the first time it is needed */
async function workTask(tx: Tx, projectId: string, work: WorkCategory, createdById: string) {
  // Meetings tasks from before there were others have no category
  const workCategory = work === "MEETING" ? null : work;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"calendar-task:" + projectId}))`;
  const select = { id: true, title: true } as const;
  return (
    (await tx.projectTask.findFirst({
      where: { projectId, source: "CALENDAR", workCategory, isActive: true },
      select,
      orderBy: { createdAt: "asc" },
    })) ??
    (await tx.projectTask.create({
      data: {
        projectId,
        title: PROJECT_WORK_TITLE[work],
        source: "CALENDAR",
        workCategory,
        createdById,
      },
      select,
    }))
  );
}

async function createCell(
  tx: Tx,
  timesheetId: string,
  employeeId: string,
  cell: { date: string; target: CalendarTarget; hours: number },
  hours: number,
): Promise<string> {
  const { target } = cell;
  const task =
    target.kind === "project"
      ? await workTask(tx, target.projectId, target.work, employeeId)
      : null;
  const entry = await tx.timesheetEntry.create({
    data: {
      timesheetId,
      date: toDbDate(cell.date),
      projectId: target.kind === "project" ? target.projectId : null,
      taskId: task?.id ?? null,
      category: target.kind === "category" ? target.category : null,
      title: task?.title ?? targetLabel(target),
      hours,
      calendarHours: cell.hours,
      // Notes are the person's to write; titles are only suggested to them
      description: "",
      source: "CALENDAR",
    },
    select: { id: true },
  });
  return entry.id;
}

async function bringInStep(
  tx: Tx,
  owner: CalendarOwner,
  timesheetId: string,
  state: CalendarWeekState,
  now: Date,
) {
  const work = workOut(state);
  const entryIds = new Map([...work.saved].map(([key, cell]) => [key, cell.entryId]));

  for (const { cell, hours } of work.adopt) {
    await tx.timesheetEntry.update({
      where: { id: cell.entryId },
      data: { calendarHours: hours },
    });
  }
  for (const cell of work.gone) {
    await tx.timesheetEntry.delete({ where: { id: cell.entryId } });
    entryIds.delete(cellKey(cell));
  }
  // Lower ones first, so a day is never over the limit on the way
  const saved = work.saved;
  const ordered = [...work.entries].sort(
    (a, b) =>
      a.hours - (saved.get(a.cell.key)?.hours ?? 0) - (b.hours - (saved.get(b.cell.key)?.hours ?? 0)),
  );
  for (const { cell, hours } of ordered) {
    const existing = saved.get(cell.key);
    if (existing && hours === 0) {
      // No room left on the day at all
      await tx.timesheetEntry.delete({ where: { id: existing.entryId } });
      entryIds.delete(cell.key);
    } else if (existing) {
      await tx.timesheetEntry.update({
        where: { id: existing.entryId },
        data: { hours, calendarHours: cell.hours },
      });
    } else {
      entryIds.set(cell.key, await createCell(tx, timesheetId, owner.employeeId, cell, hours));
    }
  }

  await tx.timesheetCalendarItem.deleteMany({ where: { id: { in: work.removeRows } } });
  await tx.timesheetCalendarItem.updateMany({
    where: { id: { in: work.releaseRows } },
    data: { entryId: null, countedMinutes: 0, overlapMinutes: 0, syncedAt: now },
  });
  for (const { item, row, want, key } of work.rows) {
    const data = {
      ...want,
      date: toDbDate(want.date),
      entryId: item.state === "counted" && key ? (entryIds.get(key) ?? null) : null,
      syncedAt: now,
    };
    if (row) {
      await tx.timesheetCalendarItem.update({
        where: { id: row.id },
        // After a decision the version stays, to notice a later move
        data: row.decision === "AUTO" ? { ...data, scheduleVersion: item.scheduleVersion } : data,
      });
    } else {
      await tx.timesheetCalendarItem.create({
        data: {
          ...data,
          timesheetId,
          commitmentId: item.id,
          part: item.part,
          scheduleVersion: item.scheduleVersion,
        },
      });
    }
  }
}

type Change = (tx: Tx, state: CalendarWeekState, timesheetId: string) => Promise<void>;

/**
 * Locks the week, makes the change (if any) and brings the week in step.
 * All of it is saved, or nothing.
 */
async function changeWeek(
  owner: CalendarOwner,
  weekStart: string,
  now: Date,
  change?: Change,
): Promise<CalendarTimeResult> {
  try {
    await prisma.$transaction(async (tx) => {
      const { id, status } = await lockWeek(tx, owner.employeeId, weekStart);
      if (!isWeekEditable(status)) {
        // Submitted in the meantime: a plain sync has nothing to do
        if (!change) return;
        throw new CalendarTimeError(
          status === "APPROVED"
            ? "This week has been approved, so its time can't be changed."
            : "This week is in review, so its calendar time can't be changed.",
        );
      }
      const read = async () =>
        (await readCalendarWeeks(tx, owner, [weekStart], now)).get(weekStart)!;
      let state = await read();
      if (change) {
        await change(tx, state, id);
        state = await read();
      }
      await bringInStep(tx, owner, id, state, now);
    }, TX_OPTIONS);
  } catch (error) {
    if (error instanceof CalendarTimeError) return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true };
}

async function audit(
  tx: Tx,
  actorId: string,
  action: string,
  timesheetId: string,
  details: Prisma.InputJsonObject,
) {
  // Not a TIMESHEET_ action: reviewers don't see these. Ids only, no titles.
  await tx.auditLog.create({
    data: { actorId, action, entityType: "Timesheet", entityId: timesheetId, details },
  });
}

// ---------------------------------------------------------------------------
// What the page calls
// ---------------------------------------------------------------------------

/**
 * Fills in a week from the person's calendar, when it can still be changed.
 * Reads first and only writes when something changed.
 */
export async function syncCalendarWeek(
  employee: CalendarEmployee,
  weekStart: string,
  now: Date = new Date(),
): Promise<CalendarTimeResult> {
  if (!isOpenWeek(weekStart, now)) return INVALID;
  const owner = await calendarOwner(employee);
  const state = (await readCalendarWeeks(prisma, owner, [weekStart], now)).get(weekStart)!;
  if (state.sheet && !isWeekEditable(state.sheet.status)) return { ok: true };
  if (isInStep(workOut(state))) return { ok: true };
  return changeWeek(owner, weekStart, now);
}

export type CalendarChoice = "include" | "remove" | "notAttended";
const DECISIONS: Record<CalendarChoice, CalendarDecision> = {
  include: "CONFIRMED",
  remove: "REMOVED",
  notAttended: "NOT_ATTENDED",
};
/** Which states each choice makes sense in */
const ALLOWED: Record<CalendarChoice, CalendarItem["state"][]> = {
  include: ["allDay", "removed", "notAttended"],
  remove: ["counted"],
  notAttended: ["counted", "removed"],
};

/**
 * Takes an activity off the week, marks it as not attended, or puts it (back)
 * on. The commitment on the calendar never changes.
 */
export async function decideCalendarItem(
  employee: CalendarEmployee,
  input: { weekStart: string; commitmentId: string; choice: CalendarChoice },
  now: Date = new Date(),
): Promise<CalendarTimeResult> {
  if (
    typeof input !== "object" ||
    input === null ||
    !isOpenWeek(input.weekStart, now) ||
    !isId(input.commitmentId) ||
    !Object.hasOwn(DECISIONS, input.choice)
  ) {
    return INVALID;
  }
  const owner = await calendarOwner(employee);
  return changeWeek(owner, input.weekStart, now, async (tx, state, timesheetId) => {
    const items = state.plan.items.filter((item) => item.id === input.commitmentId);
    if (items.length === 0) {
      throw new CalendarTimeError("This isn't on your calendar for this week any more. Reload the page.");
    }
    if (!ALLOWED[input.choice].includes(items[0].state)) {
      throw new CalendarTimeError(items[0].reason);
    }
    const decision = DECISIONS[input.choice];
    for (const item of items) {
      await tx.timesheetCalendarItem.upsert({
        where: {
          timesheetId_commitmentId_part: {
            timesheetId,
            commitmentId: item.id,
            part: item.part,
          },
        },
        update: { decision, decidedAt: now, scheduleVersion: item.scheduleVersion },
        create: {
          timesheetId,
          commitmentId: item.id,
          part: item.part,
          date: toDbDate(item.date),
          startsAt: item.startsAt,
          endsAt: item.endsAt,
          scheduleVersion: item.scheduleVersion,
          decision,
          decidedAt: now,
        },
      });
    }
    if (input.choice !== "include") await removeLinkedNotes(tx, timesheetId, input.commitmentId);
    await audit(tx, owner.employeeId, `CALENDAR_TIME_${decision}`, timesheetId, {
      commitmentId: input.commitmentId,
    });
  });
}

/**
 * Hours from before auto-fill are a note linked to the meeting, inside a cell
 * the person filled in. The note goes, and the cell loses its hours.
 */
async function removeLinkedNotes(tx: Tx, timesheetId: string, commitmentId: string) {
  const entries = await tx.timesheetEntry.findMany({
    where: { timesheetId, notes: { some: { commitmentId } } },
    include: { notes: { orderBy: { position: "asc" } } },
  });
  for (const entry of entries) {
    const going = entry.notes.filter((note) => note.commitmentId === commitmentId);
    const kept = entry.notes.filter((note) => note.commitmentId !== commitmentId);
    const removed = going.reduce((sum, note) => sum + Number(note.hours), 0);
    const hours = roundHours(Math.max(0, Number(entry.hours ?? 0) - removed));
    if (hours === 0) {
      await tx.timesheetEntry.delete({ where: { id: entry.id } });
      continue;
    }
    await tx.timesheetEntryNote.deleteMany({ where: { id: { in: going.map((note) => note.id) } } });
    await tx.timesheetEntry.update({
      where: { id: entry.id },
      data: {
        hours,
        description: notesSummary(
          kept.map((note) => ({ hours: Number(note.hours), text: note.text })),
        ),
        ...(entry.calendarHours === null
          ? {}
          : { calendarHours: roundHours(Math.max(0, Number(entry.calendarHours) - removed)) }),
      },
    });
  }
}

/**
 * Two activities of different rows had the same time: the person says which
 * one it was. The shared time goes to that one's row.
 */
export async function chooseOverlap(
  employee: CalendarEmployee,
  input: { weekStart: string; date: string; commitmentId: string; overIds: string[] },
  now: Date = new Date(),
): Promise<CalendarTimeResult> {
  if (
    typeof input !== "object" ||
    input === null ||
    !isOpenWeek(input.weekStart, now) ||
    !isValidDate(input.date) ||
    !isId(input.commitmentId) ||
    !Array.isArray(input.overIds) ||
    input.overIds.length === 0 ||
    input.overIds.length > 50 ||
    !input.overIds.every(isId)
  ) {
    return INVALID;
  }
  const owner = await calendarOwner(employee);
  return changeWeek(owner, input.weekStart, now, async (tx, state, timesheetId) => {
    const asked = [input.commitmentId, ...input.overIds].sort().join();
    const overlap = state.plan.overlaps.find(
      (item) =>
        item.date === input.date &&
        item.options.map((option) => option.commitmentId).sort().join() === asked,
    );
    if (!overlap) throw new CalendarTimeError(STALE);
    // Rows exist for every counted activity once the week has been synced
    await bringInStep(tx, owner, timesheetId, state, now);
    const rows = await tx.timesheetCalendarItem.findMany({
      where: { timesheetId, commitmentId: { in: [input.commitmentId, ...input.overIds] } },
      select: { id: true, commitmentId: true, overlapWins: true },
    });
    for (const row of rows) {
      const isChosen = row.commitmentId === input.commitmentId;
      await tx.timesheetCalendarItem.update({
        where: { id: row.id },
        data: {
          overlapWins: isChosen
            ? [...new Set([...row.overlapWins, ...input.overIds])]
            : row.overlapWins.filter((id) => id !== input.commitmentId),
          ...(isChosen ? { decidedAt: now } : {}),
        },
      });
    }
    await audit(tx, owner.employeeId, "CALENDAR_TIME_OVERLAP_CHOSEN", timesheetId, {
      commitmentId: input.commitmentId,
      over: input.overIds,
      minutes: overlap.minutes,
    });
  });
}

export type ReviewChoice = "calendar" | "keep" | "restore";

/**
 * The calendar changed under hours the person entered or changed. calendar =
 * take that change; keep = leave my hours and stop asking; restore = drop my
 * change and go back to exactly the calendar's hours.
 */
export async function reviewCalendarCell(
  employee: CalendarEmployee,
  input: {
    weekStart: string;
    date: string;
    row: RowRef;
    choice: ReviewChoice;
    /** The calendar's hours the person saw */
    calendar: number;
  },
  now: Date = new Date(),
): Promise<CalendarTimeResult> {
  if (
    typeof input !== "object" ||
    input === null ||
    !isOpenWeek(input.weekStart, now) ||
    !isValidDate(input.date) ||
    !weekDates(input.weekStart).includes(input.date) ||
    typeof input.row !== "object" ||
    input.row === null ||
    !(isId(input.row.taskId) || isInternalCategory(input.row.category)) ||
    !["calendar", "keep", "restore"].includes(input.choice) ||
    typeof input.calendar !== "number"
  ) {
    return INVALID;
  }
  const rowId = input.row.taskId ? `task:${input.row.taskId}` : `cat:${input.row.category}`;
  const owner = await calendarOwner(employee);
  return changeWeek(owner, input.weekStart, now, async (tx, state, timesheetId) => {
    const cell = state.cells.find((item) => item.rowId === rowId && item.date === input.date);
    const calendar =
      (cell && state.plan.cells.find((item) => item.key === cellKey(cell))?.hours) ?? 0;
    if (!cell || roundHours(input.calendar) !== calendar) throw new CalendarTimeError(STALE);
    if (input.choice === "restore" ? !cell.fromCalendar : cellOutcome(calendar, cell) !== "review") {
      throw new CalendarTimeError(STALE);
    }

    const entry = { where: { id: cell.entryId } };
    const hours =
      input.choice === "keep"
        ? cell.hours
        : input.choice === "restore"
          ? calendar
          : hoursAfterReview(calendar, cell);
    if (input.choice === "keep") {
      await tx.timesheetEntry.update({
        ...entry,
        data: { calendarHours: calendar, ...(cell.fromCalendar ? { editedByUser: true } : {}) },
      });
    } else if (hours === 0) {
      await tx.timesheetEntry.delete(entry);
    } else {
      if (cell.notedHours > hours) {
        throw new CalendarTimeError(
          `Your notes on this day add up to ${formatDuration(cell.notedHours)}. Shorten them to ${formatDuration(hours)} first.`,
        );
      }
      const others = (dayHours(state.sheet).get(cell.date) ?? 0) - cell.hours;
      const problem = checkCell({ hours, notes: [] }, others);
      if (problem) throw new CalendarTimeError(problem);
      await tx.timesheetEntry.update({
        ...entry,
        data: {
          hours,
          calendarHours: calendar,
          source: "CALENDAR",
          editedByUser: hours !== calendar,
        },
      });
    }
    await audit(tx, owner.employeeId, `CALENDAR_TIME_${input.choice.toUpperCase()}`, timesheetId, {
      entryId: cell.entryId,
      before: cell.hours,
      after: hours,
      calendar,
    });
  });
}

/** Marks one of the person's own personal commitments as work, or as private */
export async function classifyPersonalItem(
  employee: CalendarEmployee,
  input: { weekStart: string; commitmentId: string; countsAsWork: boolean },
  now: Date = new Date(),
): Promise<CalendarTimeResult> {
  if (
    typeof input !== "object" ||
    input === null ||
    !isOpenWeek(input.weekStart, now) ||
    !isId(input.commitmentId) ||
    typeof input.countsAsWork !== "boolean"
  ) {
    return INVALID;
  }
  const owner = await calendarOwner(employee);
  return changeWeek(owner, input.weekStart, now, async (tx) => {
    const { count } = await tx.commitment.updateMany({
      where: { id: input.commitmentId, category: "PERSONAL", createdById: owner.employeeId },
      data: { countsAsWork: input.countsAsWork, updatedById: owner.employeeId },
    });
    if (count === 0) {
      throw new CalendarTimeError("Only your own personal commitments can be changed here.");
    }
  });
}
