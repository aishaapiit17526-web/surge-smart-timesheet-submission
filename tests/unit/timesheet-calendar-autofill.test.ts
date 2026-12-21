import { describe, expect, it } from "vitest";
import { colomboLocalToUtc } from "@/lib/calendar/time";
import { validateCommitment } from "@/lib/calendar/validation";
import {
  addedSummary,
  cellOutcome,
  fitDay,
  hoursAfterReview,
  minutesToHours,
  openQuestions,
  planCalendarWeek,
  reviewText,
  type SavedCell,
  type SavedDecision,
  type WeekCommitment,
} from "@/lib/timesheet/calendar-autofill";

// Synthetic week for the tests only: Mon 7 Jun 2027 to Fri 11 Jun 2027
const WEEK = ["2027-06-07", "2027-06-08", "2027-06-09", "2027-06-10", "2027-06-11"];
const [MON, TUE, WED, THU, FRI] = WEEK;
// "Now" is Thursday 10 June, 16:15 in Colombo
const NOW = colomboLocalToUtc(THU, "16:15");

let n = 0;
function activity(
  date: string,
  start: string,
  end: string,
  extra: Partial<WeekCommitment> = {},
): WeekCommitment {
  n += 1;
  return {
    id: `c${String(n).padStart(3, "0")}`,
    title: `Activity ${n}`,
    category: "DEPARTMENT",
    kind: "MEETING",
    start: colomboLocalToUtc(date, start),
    end: colomboLocalToUtc(date, end),
    allDay: false,
    reservesWholeDay: false,
    localDate: date,
    projectId: null,
    scopeName: "Technology",
    scheduleVersion: 1,
    myStatus: "ACCEPTED",
    isOrganiser: false,
    cancelled: false,
    countsAsWork: null,
    workCategory: null,
    workProjectId: null,
    canEdit: false,
    ...extra,
  };
}
const project = (id: string): Partial<WeekCommitment> => ({ category: "PROJECT", projectId: id });
const personal = (countsAsWork: boolean | null): Partial<WeekCommitment> => ({
  category: "PERSONAL",
  scopeName: null,
  countsAsWork,
});

function plan(commitments: WeekCommitment[], decisions: SavedDecision[] = [], now = NOW) {
  return planCalendarWeek({
    weekDates: WEEK,
    commitments,
    decisions,
    projects: new Map([
      ["p1", "Example Project"],
      ["p2", "Second Project"],
    ]),
    calendarTasks: new Map([["p1:MEETING", "task-p1"]]),
    now,
  });
}
const cellsOf = (result: ReturnType<typeof plan>) =>
  Object.fromEntries(result.cells.map((cell) => [cell.key, cell.hours]));
const total = (result: ReturnType<typeof plan>) =>
  result.cells.reduce((sum, cell) => sum + cell.hours, 0);
const decided = (
  c: WeekCommitment,
  decision: SavedDecision["decision"],
  extra: Partial<SavedDecision> = {},
): SavedDecision => ({
  commitmentId: c.id,
  decision,
  overlapWins: [],
  scheduleVersion: c.scheduleVersion,
  ...extra,
});

describe("which activities count, and where", () => {
  it("puts a finished department meeting on Meeting", () => {
    const result = plan([activity(MON, "10:00", "10:45")]);
    expect(cellsOf(result)).toEqual({ [`cat:MEETING|${MON}`]: 0.75 });
    expect(result.items[0]).toMatchObject({
      state: "counted",
      timeLabel: "10:00–10:45",
      cellKey: `cat:MEETING|${MON}`,
    });
  });

  it("puts project meetings and project focus time on that project's own row", () => {
    const result = plan([
      activity(TUE, "09:30", "10:30", project("p1")),
      activity(TUE, "13:30", "15:00", { ...project("p2"), kind: "FOCUS" }),
    ]);
    expect(cellsOf(result)).toEqual({
      [`project:p1:MEETING|${TUE}`]: 1,
      [`project:p2:FOCUS|${TUE}`]: 1.5,
    });
    // p2 has no Project meetings task yet, so no cell to point at
    expect(result.items.map((item) => item.cellKey)).toEqual([`task:task-p1|${TUE}`, null]);
  });

  it("puts learning on Training and other focus time on Other", () => {
    const result = plan([
      activity(WED, "09:00", "10:00", { kind: "LEARNING" }),
      activity(WED, "10:00", "11:00", { kind: "FOCUS" }),
      activity(WED, "11:00", "12:00", { ...project("p1"), kind: "LEARNING" }),
    ]);
    expect(cellsOf(result)).toEqual({
      [`cat:TRAINING|${WED}`]: 2,
      [`cat:OTHER|${WED}`]: 1,
    });
  });

  it("uses Meeting for a project the person can't log time to", () => {
    expect(cellsOf(plan([activity(TUE, "09:30", "10:30", project("p9"))]))).toEqual({
      [`cat:MEETING|${TUE}`]: 1,
    });
  });

  it("counts a personal commitment only when it is marked as work", () => {
    const result = plan([
      activity(MON, "09:00", "10:00", { ...personal(true), kind: "LEARNING" }),
      activity(MON, "10:00", "11:00", personal(false)),
      activity(MON, "11:00", "12:00", personal(null)),
    ]);
    expect(result.items.map((item) => item.state)).toEqual(["counted", "private", "unclassified"]);
    expect(cellsOf(result)).toEqual({ [`cat:TRAINING|${MON}`]: 1 });
  });

  it("never looks at titles: 'Client sprint planning' stays private until marked", () => {
    const c = activity(MON, "09:00", "10:00", { ...personal(null), title: "Client sprint planning" });
    expect(plan([c]).cells).toEqual([]);
    const lunch = activity(MON, "12:00", "13:00", { ...personal(true), title: "Lunch and learn" });
    expect(total(plan([lunch]))).toBe(1);
  });

  it("puts personal work on the row of its category, for the project chosen", () => {
    const work = (extra: Partial<WeekCommitment>) => ({ ...personal(true), ...extra });
    const result = plan([
      activity(MON, "09:00", "11:00", work({ kind: "FOCUS", workCategory: "FOCUS", workProjectId: "p1" })),
      activity(MON, "11:00", "12:00", work({ kind: "FOCUS", workCategory: "DOCUMENTATION", workProjectId: "p1" })),
      activity(MON, "13:00", "14:00", work({ kind: "FOCUS", workCategory: "RESEARCH" })),
      activity(MON, "14:00", "14:30", work({ kind: "FOCUS", workCategory: "TESTING" })),
      // A project the person can't log time to: under Internal
      activity(MON, "15:00", "16:00", work({ kind: "FOCUS", workCategory: "DOCUMENTATION", workProjectId: "p9" })),
      // Only the project the person chose counts, not another field
      activity(MON, "16:00", "17:00", work({ projectId: "p1" })),
    ]);
    expect(cellsOf(result)).toEqual({
      [`project:p1:FOCUS|${MON}`]: 2,
      [`project:p1:DOCUMENTATION|${MON}`]: 1,
      [`cat:RESEARCH|${MON}`]: 1,
      [`cat:OTHER|${MON}`]: 0.5,
      [`cat:DOCUMENTATION|${MON}`]: 1,
      [`cat:MEETING|${MON}`]: 1,
    });
    expect(result.items[0].targetLabel).toMatch(/^Development · /);
  });

  it("never counts private time, whatever category or project it once had", () => {
    const c = activity(MON, "09:00", "10:00", {
      ...personal(false), workCategory: "FOCUS", workProjectId: "p1",
    });
    expect(plan([c]).cells).toEqual([]);
  });

  it("leaves out declined, cancelled, deadline, reminder and leave items", () => {
    const result = plan([
      activity(MON, "08:00", "09:00", { myStatus: "DECLINED" }),
      activity(MON, "09:00", "10:00", { cancelled: true }),
      activity(TUE, "17:00", "17:15", { kind: "DEADLINE" }),
      activity(WED, "08:00", "08:15", { kind: "REMINDER" }),
      activity(WED, "09:00", "17:00", { kind: "LEAVE" }),
    ]);
    expect(result.items.map((item) => item.state)).toEqual([
      "declined",
      "cancelled",
      "info",
      "info",
      "info",
    ]);
    expect(result.cells).toEqual([]);
  });

  it("counts an invitation even when it was never answered", () => {
    const invited = activity(MON, "09:00", "10:00", { myStatus: "PENDING" });
    const mine = activity(MON, "10:00", "11:00", { myStatus: "PENDING", isOrganiser: true });
    expect(plan([invited, mine]).items.map((item) => item.state)).toEqual(["counted", "counted"]);
    expect(total(plan([invited, mine]))).toBe(2);
    expect(total(plan([invited, mine], [decided(invited, "NOT_ATTENDED")]))).toBe(1);
  });

  it("asks again when a confirmed all-day activity has moved since", () => {
    const c = activity(MON, "09:00", "10:00", {
      allDay: true,
      reservesWholeDay: true,
      scheduleVersion: 2,
    });
    expect(plan([c], [decided(c, "CONFIRMED", { scheduleVersion: 1 })]).items[0].state).toBe("allDay");
  });

  it("waits until an activity has ended, in Colombo time", () => {
    const result = plan([
      activity(THU, "15:15", "16:15"),
      activity(THU, "16:00", "17:00"),
      activity(FRI, "10:00", "11:00"),
    ]);
    expect(result.items.map((item) => item.state)).toEqual(["counted", "future", "future"]);
    expect(total(result)).toBe(1);
  });

  it("keeps what the person removed or marked as not attended off", () => {
    const [a, b] = [activity(MON, "09:00", "10:00"), activity(MON, "10:00", "11:00")];
    const result = plan([a, b], [decided(a, "REMOVED"), decided(b, "NOT_ATTENDED")]);
    expect(result.items.map((item) => item.state)).toEqual(["removed", "notAttended"]);
    expect(result.cells).toEqual([]);
  });

  it("counts an all-day commitment as a normal day only once confirmed", () => {
    const day = activity(TUE, "00:00", "23:59", {
      kind: "LEARNING",
      allDay: true,
      reservesWholeDay: true,
    });
    expect(plan([day]).items[0].state).toBe("allDay");
    expect(total(plan([day], [decided(day, "CONFIRMED")]))).toBe(7);
    expect(plan([{ ...day, reservesWholeDay: false }]).items[0].state).toBe("info");
  });

  it("says so when work is on a weekend instead of dropping it silently", () => {
    const late = colomboLocalToUtc("2027-06-14", "09:00");
    const result = plan([activity("2027-06-12", "10:00", "11:00")], [], late);
    expect(result.items).toEqual([]);
    expect(result.weekend).toMatchObject([{ date: "2027-06-12", minutes: 60 }]);
  });
});

describe("time calculation", () => {
  it("adds meetings one after the other: 9-10 and 10-11 is 2 h", () => {
    expect(total(plan([activity(MON, "09:00", "10:00"), activity(MON, "10:00", "11:00")]))).toBe(2);
  });

  it("counts shared time once: 9-10 and 9:30-10:30 is 1.5 h", () => {
    const result = plan([activity(MON, "09:00", "10:00"), activity(MON, "09:30", "10:30")]);
    expect(total(result)).toBe(1.5);
    expect(result.items.map((i) => [i.countedMinutes, i.overlapMinutes])).toEqual([
      [60, 0],
      [30, 30],
    ]);
  });

  it("counts 10-11 twice as 1 h, and the same commitment given twice once", () => {
    const c = activity(MON, "10:00", "11:00");
    expect(total(plan([c, activity(MON, "10:00", "11:00")]))).toBe(1);
    expect(total(plan([c, c]))).toBe(1);
  });

  it("project 9-10, work study 14-16 and private lunch 12-13 is 3 h", () => {
    const result = plan([
      activity(MON, "09:00", "10:00", project("p1")),
      activity(MON, "14:00", "16:00", { ...personal(true), kind: "LEARNING" }),
      activity(MON, "12:00", "13:00", personal(false)),
    ]);
    expect(cellsOf(result)).toEqual({
      [`project:p1:MEETING|${MON}`]: 1,
      [`cat:TRAINING|${MON}`]: 2,
    });
  });

  it("rounds to 15 minutes after adding up, not per activity", () => {
    expect([0, 5, 45, 52, 53, 90].map(minutesToHours)).toEqual([0, 0.25, 0.75, 0.75, 1, 1.5]);
    // Three times 10 minutes is 30 minutes, not 3 x 15
    const result = plan([
      activity(MON, "09:00", "09:10"),
      activity(MON, "10:00", "10:10"),
      activity(MON, "11:00", "11:10"),
    ]);
    expect(total(result)).toBe(0.5);
  });

  it("splits an activity that crosses midnight between its days", () => {
    const c = activity(MON, "22:00", "23:00", { end: colomboLocalToUtc(TUE, "01:30") });
    const result = plan([c]);
    expect(cellsOf(result)).toEqual({ [`cat:MEETING|${MON}`]: 2, [`cat:MEETING|${TUE}`]: 1.5 });
    expect(result.items.map((item) => [item.key, item.timeLabel])).toEqual([
      [`${c.id}:0`, "22:00–00:00"],
      [`${c.id}:1`, "00:00–01:30"],
    ]);
  });

  it("uses the Colombo date, not the UTC date", () => {
    // 02:00 on Tuesday in Colombo is still Monday in UTC
    expect(plan([activity(TUE, "02:00", "03:00")]).cells[0].date).toBe(TUE);
  });

  it("doesn't count time already logged with a start and end time", () => {
    const result = planCalendarWeek({
      weekDates: WEEK,
      commitments: [activity(MON, "10:00", "11:00"), activity(MON, "14:00", "15:00")],
      decisions: [],
      projects: new Map(),
      calendarTasks: new Map(),
      logged: [{ date: MON, startMinutes: 9 * 60, endMinutes: 10 * 60 + 30 }],
      now: NOW,
    });
    expect(total(result)).toBe(1.5);
    expect(result.items[0]).toMatchObject({ countedMinutes: 30, overlapMinutes: 30 });
  });

  it("treats each occurrence of a repeating meeting on its own", () => {
    const standups = [MON, TUE, WED].map((date) =>
      activity(date, "09:00", "09:15", { title: "Daily stand-up" }),
    );
    const result = plan(standups, [decided(standups[1], "NOT_ATTENDED")]);
    expect(cellsOf(result)).toEqual({ [`cat:MEETING|${MON}`]: 0.25, [`cat:MEETING|${WED}`]: 0.25 });
  });
});

describe("overlaps between different rows", () => {
  const a = activity(MON, "09:00", "10:00", project("p1"));
  const b = activity(MON, "09:30", "10:30", project("p2"));

  it("charges neither project for the shared time until the person chooses", () => {
    const result = plan([a, b]);
    expect(cellsOf(result)).toEqual({ [`project:p1:MEETING|${MON}`]: 0.5, [`project:p2:MEETING|${MON}`]: 0.5 });
    expect(result.overlaps).toMatchObject([
      { date: MON, minutes: 30, timeLabel: "09:30–10:00", options: [{ commitmentId: a.id }, { commitmentId: b.id }] },
    ]);
  });

  it("gives it to the chosen one, once", () => {
    const result = plan([a, b], [decided(b, "AUTO", { overlapWins: [a.id] })]);
    expect(result.overlaps).toEqual([]);
    expect(cellsOf(result)).toEqual({ [`project:p1:MEETING|${MON}`]: 0.5, [`project:p2:MEETING|${MON}`]: 1 });
  });

  it("asks nothing when one of them was removed", () => {
    const result = plan([a, b], [decided(b, "REMOVED")]);
    expect(result.overlaps).toEqual([]);
    expect(cellsOf(result)).toEqual({ [`project:p1:MEETING|${MON}`]: 1 });
  });

  it("doesn't let a declined or private one take time", () => {
    const result = plan([
      a,
      { ...b, myStatus: "DECLINED" },
      activity(MON, "09:00", "10:00", personal(false)),
    ]);
    expect(cellsOf(result)).toEqual({ [`project:p1:MEETING|${MON}`]: 1 });
  });
});

describe("the 12-hour day", () => {
  const cell = (key: string, hours: number, firstStart: number) => ({ key, hours, firstStart });

  it("fills up to 12 hours and reports what didn't fit", () => {
    const placed = fitDay([cell("b", 3, 600), cell("a", 2, 540)], () => 0, 8.5);
    expect(placed.map((p) => [p.cell.key, p.hours, p.held])).toEqual([
      ["a", 2, 0],
      ["b", 1.5, 1.5],
    ]);
  });

  it("doesn't take hours from a cell that already has them", () => {
    const current = (c: { key: string }) => (c.key === "b" ? 3 : 0);
    const placed = fitDay([cell("a", 2, 540), cell("b", 3, 600)], current, 8);
    expect(placed.map((p) => [p.cell.key, p.hours, p.held])).toEqual([
      ["a", 1, 1],
      ["b", 3, 0],
    ]);
  });

  it("never goes over when other hours aren't in 15-minute steps", () => {
    expect(fitDay([cell("a", 2, 0)], () => 0, 10.33)[0].hours).toBe(1.5);
  });
});

describe("the calendar against saved hours", () => {
  const cell = (extra: Partial<SavedCell>): SavedCell => ({
    entryId: "e1",
    target: "cat:MEETING",
    date: MON,
    hours: 1,
    fromCalendar: true,
    edited: false,
    calendarHours: 1,
    notedHours: 0,
    noteCount: 0,
    ...extra,
  });

  it("follows the calendar in cells nobody has touched", () => {
    expect(cellOutcome(0, null)).toBe("none");
    expect(cellOutcome(1, null)).toBe("fill");
    expect(cellOutcome(2, cell({}))).toBe("fill");
    expect(cellOutcome(0, cell({}))).toBe("fill");
  });

  it("asks before touching the person's hours or notes", () => {
    expect(cellOutcome(1, cell({ edited: true, hours: 2 }))).toBe("none");
    expect(cellOutcome(1.5, cell({ edited: true, hours: 2 }))).toBe("review");
    expect(cellOutcome(1, cell({ fromCalendar: false, calendarHours: null }))).toBe("review");
    expect(cellOutcome(0, cell({ fromCalendar: false, calendarHours: null }))).toBe("none");
    expect(cellOutcome(0.5, cell({ noteCount: 1, notedHours: 1 }))).toBe("review");
    expect(cellOutcome(1.5, cell({ noteCount: 1, notedHours: 1 }))).toBe("fill");
  });

  it("keeps hours the person added on top when they take the change", () => {
    expect(hoursAfterReview(1.5, cell({ edited: true, hours: 3 }))).toBe(3.5);
    expect(hoursAfterReview(1.5, cell({ edited: true, hours: 0.5 }))).toBe(1.5);
    expect(hoursAfterReview(1, cell({ fromCalendar: false, calendarHours: null, hours: 2 }))).toBe(3);
  });

  it("says what happened in plain words", () => {
    const review = {
      cellKey: "", date: MON, row: { category: "MEETING" as const }, rowLabel: "Meeting",
      hours: 2, before: 1, calendar: 1.5, after: 2.5, manual: false,
    };
    expect(reviewText(review)).toBe(
      "Meeting, Mon 7 Jun: the calendar changed from 1 h to 1 h 30 min. Your 2 h was kept.",
    );
    expect(reviewText({ ...review, manual: true, before: 0 })).toContain("nothing was added");
    expect(addedSummary({ activities: 6, hours: 4.5 })).toBe("6 calendar activities added • 4 h 30 min");
    expect(
      openQuestions({
        items: [], added: { activities: 0, hours: 0 }, adjusted: 0,
        reviews: [review], overlaps: [], held: [], weekend: [],
      }),
    ).toBe(1);
  });
});

describe("marking a personal commitment as work", () => {
  const body = {
    category: "PERSONAL", kind: "FOCUS", title: "Reading",
    date: MON, startTime: "09:00", endTime: "10:00",
  };
  const value = (extra: object) => {
    const result = validateCommitment({ ...body, ...extra });
    return result.ok ? result.value.countsAsWork : result.errors;
  };

  it("is only kept for personal meetings, learning and focus time", () => {
    expect(value({ countsAsWork: true })).toBe(true);
    expect(value({ countsAsWork: false })).toBe(false);
    expect(value({})).toBeNull();
    expect(value({ countsAsWork: true, kind: "REMINDER" })).toBeNull();
    expect(value({ countsAsWork: true, category: "DEPARTMENT", departmentId: "d1", participantIds: [] })).toBeNull();
    expect(value({ countsAsWork: "yes" })).toEqual({ countsAsWork: "Choose Private or Work." });
  });

  it("takes a category and a project only for work", () => {
    const work = (extra: object) => {
      const result = validateCommitment({ ...body, ...extra });
      return result.ok ? [result.value.workCategory, result.value.workProjectId] : result.errors;
    };
    const chosen = { workCategory: "RESEARCH", workProjectId: "p1" };
    expect(work({ countsAsWork: true, ...chosen })).toEqual(["RESEARCH", "p1"]);
    expect(work({ countsAsWork: true })).toEqual([null, null]);
    expect(work({ countsAsWork: false, ...chosen })).toEqual([null, null]);
    expect(work(chosen)).toEqual([null, null]);
    expect(work({ countsAsWork: true, ...chosen, kind: "LEAVE" })).toEqual([null, null]);
    expect(work({ countsAsWork: true, workCategory: "GYM" })).toHaveProperty("workCategory");
    expect(work({ countsAsWork: true, workProjectId: "../x" })).toHaveProperty("workProjectId");
  });
});
