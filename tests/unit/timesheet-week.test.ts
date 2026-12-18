import { describe, expect, it } from "vitest";
import {
  addDays,
  blockPosition,
  canLogTime,
  checkNewEntry,
  durationHours,
  formatHours,
  formatLongDate,
  fromMinutes,
  hasTimesheetApprover,
  hoursOnDate,
  isReminderDue,
  isValidDate,
  isValidTime,
  isWeekEditable,
  lastLoggableDay,
  layoutLanes,
  localDateTime,
  mondayOf,
  overtimeHours,
  reportedHours,
  slotTimes,
  submitReminderAt,
  totalHours,
  weekDates,
  weekRangeLabel,
  weekStatusText,
  type NewEntryInput,
  type TimeEntry,
  type TimesheetWeek,
} from "@/lib/timesheet/week";

const ENTRIES: TimeEntry[] = [
  {
    id: "a",
    date: "2026-12-16",
    start: "09:00",
    end: "12:30",
    title: "EduTrack login validation",
    note: "",
    source: "MANUAL",
  },
  {
    id: "b",
    date: "2026-12-17",
    start: "09:00",
    end: "11:00",
    title: "FitPulse PR review",
    note: "",
    source: "MANUAL",
  },
];

const GOOD: NewEntryInput = {
  date: "2026-12-16",
  start: "14:00",
  end: "17:00",
  title: "EduTrack login tests",
  note: "",
  source: "MANUAL",
};

describe("dates", () => {
  it("lists Monday to Friday of a week", () => {
    expect(weekDates("2026-12-14")).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
    ]);
  });

  it("adds days across a month end", () => {
    expect(addDays("2026-11-30", 2)).toBe("2026-12-02");
  });

  it("labels a week, including one that spans two months", () => {
    expect(weekRangeLabel("2026-12-14")).toBe("14–18 Dec");
    expect(weekRangeLabel("2026-11-30")).toBe("30 Nov–4 Dec");
  });

  it("formats a long date", () => {
    expect(formatLongDate("2026-12-16")).toBe("Wed, 16 Dec 2026");
  });

  it("only lets time be added to today or earlier", () => {
    expect(canLogTime("2026-12-16", "2026-12-17")).toBe(true);
    expect(canLogTime("2026-12-17", "2026-12-17")).toBe(true);
    expect(canLogTime("2026-12-18", "2026-12-17")).toBe(false);
  });
});

describe("hours", () => {
  it("works out the duration from start and end", () => {
    expect(durationHours("14:00", "17:00")).toBe(3);
    expect(durationHours("09:00", "12:30")).toBe(3.5);
    expect(durationHours("12:00", "11:00")).toBe(0);
  });

  it("formats hours", () => {
    expect(formatHours(3.5)).toBe("3.5 h");
    expect(formatHours(8)).toBe("8 h");
  });

  it("adds up hours per day and per week, with the paid break", () => {
    expect(totalHours(ENTRIES)).toBe(5.5);
    // 3.5 h logged + 1 h break
    expect(hoursOnDate(ENTRIES, "2026-12-16")).toBe(4.5);
    expect(hoursOnDate(ENTRIES, "2026-12-18")).toBe(0);
    // (3.5 + 1) + (2 + 1)
    expect(reportedHours(ENTRIES)).toBe(7.5);
  });

  it("only counts overtime above 40 hours", () => {
    expect(overtimeHours(21.5)).toBe(0);
    expect(overtimeHours(40)).toBe(0);
    expect(overtimeHours(44.5)).toBe(4.5);
  });

  it("places a block on the calendar from 09:00", () => {
    expect(blockPosition("09:00", "12:30", 60)).toEqual({
      top: 0,
      height: 210,
    });
    expect(blockPosition("14:00", "17:00", 60)).toEqual({
      top: 300,
      height: 180,
    });
  });
});

describe("checkNewEntry", () => {
  const today = "2026-12-17";

  it("accepts a valid entry, with or without a note", () => {
    expect(checkNewEntry(GOOD, today)).toBeNull();
    expect(checkNewEntry({ ...GOOD, note: "Wrote tests" }, today)).toBeNull();
  });

  it("rejects a future day", () => {
    expect(checkNewEntry({ ...GOOD, date: "2026-12-18" }, today)).toMatch(
      /today or an earlier day/,
    );
  });

  it("rejects an end time before the start time", () => {
    expect(
      checkNewEntry({ ...GOOD, start: "17:00", end: "14:00" }, today),
    ).toMatch(/after the start time/);
  });

  it("rejects missing times or title", () => {
    expect(checkNewEntry({ ...GOOD, start: "" }, today)).toMatch(/start time/);
    expect(checkNewEntry({ ...GOOD, title: "  " }, today)).toMatch(/title/);
  });

  it("needs a note for time from a connected tool", () => {
    expect(checkNewEntry({ ...GOOD, source: "OUTLOOK" }, today)).toMatch(
      /note/,
    );
    expect(
      checkNewEntry({ ...GOOD, source: "JIRA", note: "Fixed EDU-12" }, today),
    ).toBeNull();
  });

  it("rejects time in the break, but allows time right next to it", () => {
    expect(
      checkNewEntry({ ...GOOD, start: "12:00", end: "13:00" }, today),
    ).toMatch(/break/);
    expect(
      checkNewEntry({ ...GOOD, start: "13:30", end: "14:00" }, today),
    ).toBeNull();
  });
});

describe("overlapping entries", () => {
  const entry = (id: string, start: string, end: string): TimeEntry => ({
    id,
    date: "2026-12-16",
    start,
    end,
    title: id,
    note: "",
    source: "MANUAL",
  });

  it("counts overlapping time once in the day", () => {
    const both = [entry("a", "09:00", "12:30"), entry("b", "10:00", "11:00")];
    // 3.5 h of clock time + 1 h break, not 4.5 h + 1 h
    expect(hoursOnDate(both, "2026-12-16")).toBe(4.5);
  });

  it("puts overlapping entries side by side", () => {
    const lanes = layoutLanes([
      entry("a", "09:00", "12:30"),
      entry("b", "10:00", "11:00"),
      entry("c", "14:00", "15:00"),
    ]);
    expect(lanes.a).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.b).toEqual({ lane: 1, lanes: 2 });
    // Nothing overlaps c, so it gets the full width
    expect(lanes.c).toEqual({ lane: 0, lanes: 1 });
  });

  it("cuts calendar slots short next to the break", () => {
    expect(slotTimes(11)).toEqual({ start: "11:00", end: "12:00" });
    expect(slotTimes(12)).toEqual({ start: "12:00", end: "12:30" });
    expect(slotTimes(13)).toEqual({ start: "13:30", end: "14:00" });
  });
});

describe("weeks", () => {
  it("turns minutes back into a time", () => {
    expect(fromMinutes(570)).toBe("09:30");
    expect(fromMinutes(17 * 60)).toBe("17:00");
  });

  it("lets drafts and sent-back weeks be edited, but not submitted ones", () => {
    expect(isWeekEditable("DRAFT")).toBe(true);
    expect(isWeekEditable("REJECTED")).toBe(true);
    expect(isWeekEditable("SUBMITTED")).toBe(false);
    expect(isWeekEditable("APPROVED")).toBe(false);
  });

  it("picks today for this week and Friday for a past week", () => {
    expect(lastLoggableDay("2026-12-14", "2026-12-17")).toBe("2026-12-17");
    expect(lastLoggableDay("2026-12-07", "2026-12-17")).toBe("2026-12-11");
  });
});

describe("submit reminder", () => {
  const week = (status: TimesheetWeek["status"]): TimesheetWeek => ({
    weekStart: "2026-12-14",
    status,
    statusLabel: "",
    submittedNote: "",
    decisionNote: "",
    entries: [],
    meetings: [],
  });

  it("is set for Friday 18:00, one hour after the working day ends", () => {
    expect(submitReminderAt("2026-12-14")).toEqual({
      date: "2026-12-18",
      time: "18:00",
    });
  });

  it("is due from Friday 18:00 if the week isn't submitted", () => {
    expect(isReminderDue(week("DRAFT"), "2026-12-18", "17:59")).toBe(false);
    expect(isReminderDue(week("DRAFT"), "2026-12-18", "18:00")).toBe(true);
    expect(isReminderDue(week("REJECTED"), "2026-12-21", "09:00")).toBe(true);
  });

  it("is never due for a submitted or approved week", () => {
    expect(isReminderDue(week("SUBMITTED"), "2026-12-21", "09:00")).toBe(false);
    expect(isReminderDue(week("APPROVED"), "2026-12-21", "09:00")).toBe(false);
  });
});

describe("database helpers", () => {
  it("finds the Monday of any day's week", () => {
    expect(mondayOf("2026-12-17")).toBe("2026-12-14"); // Thursday
    expect(mondayOf("2026-12-14")).toBe("2026-12-14"); // Monday
    expect(mondayOf("2026-12-20")).toBe("2026-12-14"); // Sunday
    expect(mondayOf("2026-12-02")).toBe("2026-11-30"); // across a month
  });

  it("only accepts real dates and times from the browser", () => {
    expect(isValidDate("2026-12-17")).toBe(true);
    expect(isValidDate("2026-02-31")).toBe(false);
    expect(isValidDate("17/12/2026")).toBe(false);
    expect(isValidDate(42)).toBe(false);
    expect(isValidTime("09:30")).toBe(true);
    expect(isValidTime("24:00")).toBe(false);
    expect(isValidTime("9:30")).toBe(false);
  });

  it("reads today and now in Sri Lanka time", () => {
    // 09:00 UTC is 14:30 in Colombo (UTC+5:30)
    expect(
      localDateTime("Asia/Colombo", new Date("2026-12-17T09:00:00Z")),
    ).toEqual({ today: "2026-12-17", now: "14:30" });
    // 20:00 UTC is already the next day in Colombo
    expect(
      localDateTime("Asia/Colombo", new Date("2026-12-17T20:00:00Z")),
    ).toEqual({ today: "2026-12-18", now: "01:30" });
  });

  it("words each status from what is saved", () => {
    const base = {
      isCurrentWeek: false,
      hasApprover: true,
      submittedOn: "2026-12-04",
      decidedBy: "Ruwan Perera",
      decidedOn: "2026-12-07",
      comment: null,
    };
    expect(
      weekStatusText({
        ...base,
        status: "DRAFT",
        isCurrentWeek: true,
        submittedOn: null,
      }),
    ).toEqual({
      statusLabel: "Draft",
      submittedNote: "Not submitted yet",
      decisionNote: "",
    });
    expect(weekStatusText({ ...base, status: "APPROVED" })).toEqual({
      statusLabel: "Approved · Ruwan Perera",
      submittedNote: "Submitted Fri 4 Dec",
      decisionNote: "Approved on Mon 7 Dec.",
    });
    expect(
      weekStatusText({ ...base, status: "REJECTED", comment: "Add Thursday" })
        .decisionNote,
    ).toBe("Add Thursday");
    expect(weekStatusText({ ...base, status: "SUBMITTED" }).statusLabel).toBe(
      "Submitted · waiting for approval",
    );
    expect(
      weekStatusText({ ...base, status: "SUBMITTED", hasApprover: false })
        .statusLabel,
    ).toBe("Submitted");
  });

  it("knows who has nobody to approve their timesheets", () => {
    // An employee in a department with a head
    expect(hasTimesheetApprover("sahan", "ruwan")).toBe(true);
    // The head of the department themselves
    expect(hasTimesheetApprover("ruwan", "ruwan")).toBe(false);
    // A department with no head, like Human Resources
    expect(hasTimesheetApprover("dilini", null)).toBe(false);
  });
});
