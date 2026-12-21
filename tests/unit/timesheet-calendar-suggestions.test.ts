import { describe, expect, it } from "vitest";
import { colomboLocalToUtc } from "@/lib/calendar/time";
import {
  calendarNoteText,
  calendarWeek,
  isAddable,
  minutesToHours,
  type CalendarLink,
  type WeekCommitment,
} from "@/lib/timesheet/calendar-suggestions";

// Synthetic week for the tests only: Mon 7 Jun 2027 to Fri 11 Jun 2027
const WEEK = ["2027-06-07", "2027-06-08", "2027-06-09", "2027-06-10", "2027-06-11"];
// "Now" is Thursday 10 June, 16:15 in Colombo
const NOW = colomboLocalToUtc("2027-06-10", "16:15");

let n = 0;
function meeting(
  date: string,
  start: string,
  end: string,
  extra: Partial<WeekCommitment> = {},
): WeekCommitment {
  n += 1;
  return {
    id: `c${n}`,
    title: `Meeting ${n}`,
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
    ...extra,
  };
}

function week(commitments: WeekCommitment[], links: CalendarLink[] = []) {
  return calendarWeek({
    weekDates: WEEK,
    commitments,
    links,
    projects: new Map([["p1", "Example Project"]]),
    calendarTasks: new Map([["p1", "task-p1"]]),
    now: NOW,
  });
}

describe("rounding calendar time", () => {
  it("rounds to the nearest 15 minutes, at least 15 minutes", () => {
    expect(minutesToHours(0)).toBe(0);
    expect(minutesToHours(5)).toBe(0.25);
    expect(minutesToHours(45)).toBe(0.75);
    expect(minutesToHours(52)).toBe(0.75);
    expect(minutesToHours(53)).toBe(1);
    expect(minutesToHours(90)).toBe(1.5);
  });
});

describe("what a commitment adds to the timesheet", () => {
  it("adds an accepted meeting that is over to Meeting", () => {
    const [item] = week([meeting("2027-06-07", "10:00", "10:45")]);
    expect(item.state).toBe("ready");
    expect(item.hours).toBe(0.75);
    expect(item.target).toEqual({ kind: "category", category: "MEETING" });
    expect(item.targetLabel).toBe("Meeting");
    expect(item.timeLabel).toBe("10:00–10:45");
    expect(isAddable(item)).toBe(true);
  });

  it("sends a project meeting to that project's Project meetings row", () => {
    const [item] = week([
      meeting("2027-06-08", "09:30", "10:30", { category: "PROJECT", projectId: "p1" }),
    ]);
    expect(item.target).toEqual({
      kind: "projectMeetings",
      projectId: "p1",
      projectName: "Example Project",
      taskId: "task-p1",
    });
    expect(item.targetLabel).toBe("Project meetings · Example Project");
  });

  it("uses Meeting for a project the person can't log time to", () => {
    const [item] = week([
      meeting("2027-06-08", "09:30", "10:30", { category: "PROJECT", projectId: "p9" }),
    ]);
    expect(item.target).toEqual({ kind: "category", category: "MEETING" });
  });

  it("sends learning to Training, and lets unanswered invitations be added", () => {
    const [item] = week([
      meeting("2027-06-09", "11:00", "12:00", {
        category: "COMPANY",
        kind: "LEARNING",
        myStatus: "PENDING",
      }),
    ]);
    expect(item.state).toBe("pending");
    expect(item.targetLabel).toBe("Training");
    expect(isAddable(item)).toBe(true);
  });

  it("treats the organiser as attending", () => {
    const [item] = week([
      meeting("2027-06-07", "09:00", "09:30", { myStatus: "PENDING", isOrganiser: true }),
    ]);
    expect(item.state).toBe("ready");
  });

  it("never adds personal, focus, declined, deadline, reminder or leave items", () => {
    const items = week([
      meeting("2027-06-07", "08:00", "09:00", { category: "PERSONAL" }),
      meeting("2027-06-07", "13:00", "15:00", { kind: "FOCUS" }),
      meeting("2027-06-08", "08:00", "09:00", { myStatus: "DECLINED" }),
      meeting("2027-06-08", "17:00", "17:15", { kind: "DEADLINE" }),
      meeting("2027-06-09", "08:00", "08:15", { kind: "REMINDER" }),
      meeting("2027-06-09", "09:00", "17:00", { kind: "LEAVE" }),
    ]);
    expect(items.map((item) => item.state)).toEqual([
      "personal",
      "focus",
      "declined",
      "info",
      "info",
      "info",
    ]);
    expect(items.some(isAddable)).toBe(false);
  });

  it("waits until a meeting has ended", () => {
    const items = week([
      meeting("2027-06-10", "15:00", "16:00"),
      meeting("2027-06-10", "16:00", "17:00"),
      meeting("2027-06-11", "10:00", "11:00"),
    ]);
    expect(items.map((item) => item.state)).toEqual(["ready", "future", "future"]);
    expect(items[1].reason).toContain("after it ends at 17:00");
  });

  it("leaves out weekend commitments", () => {
    expect(week([meeting("2027-06-12", "10:00", "11:00")])).toEqual([]);
  });
});

describe("overlapping meetings", () => {
  it("counts the shared time once, in start order", () => {
    const [first, second] = week([
      meeting("2027-06-10", "15:00", "16:00"),
      meeting("2027-06-10", "15:30", "16:00"),
    ]);
    expect(first.hours).toBe(1);
    expect(second.state).toBe("covered");
    expect(second.hours).toBe(0);
    expect(second.reason).toContain(first.title);
  });

  it("gives a partly overlapping meeting only its own time", () => {
    const [, second] = week([
      meeting("2027-06-07", "14:00", "15:00"),
      meeting("2027-06-07", "14:30", "15:30"),
    ]);
    expect(second.state).toBe("ready");
    expect(second.hours).toBe(0.5);
  });

  it("doesn't let a declined meeting take the time", () => {
    const [declined, accepted] = week([
      meeting("2027-06-07", "14:00", "15:00", { myStatus: "DECLINED" }),
      meeting("2027-06-07", "14:00", "15:00"),
    ]);
    expect(declined.state).toBe("declined");
    expect(accepted.hours).toBe(1);
  });

  it("counts an all-day commitment that reserves the day as a normal day", () => {
    const allDay = meeting("2027-06-08", "00:00", "23:59", {
      kind: "LEARNING",
      allDay: true,
      reservesWholeDay: true,
    });
    const items = week([allDay, meeting("2027-06-08", "10:00", "11:00")]);
    // A normal day is 7 hours (the break isn't counted)
    expect(items[0].hours).toBe(7);
    expect(items[0].timeLabel).toBe("All day");
    expect(items[1].state).toBe("covered");
  });

  it("doesn't add an all-day item that doesn't reserve the day", () => {
    const [item] = week([
      meeting("2027-06-08", "00:00", "23:59", { allDay: true, reservesWholeDay: false }),
    ]);
    expect(item.state).toBe("info");
  });
});

describe("meetings already on the timesheet", () => {
  it("shows them as added, with the row and hours", () => {
    const m = meeting("2027-06-07", "10:00", "10:45");
    const [item] = week(
      [m],
      [{ commitmentId: m.id, scheduleVersion: 1, hours: 0.75, date: "2027-06-07", rowLabel: "Meeting" }],
    );
    expect(item.state).toBe("added");
    expect(item.added).toEqual({ hours: 0.75, date: "2027-06-07", rowLabel: "Meeting", moved: false });
    expect(isAddable(item)).toBe(false);
  });

  it("notices when the meeting moved after it was added", () => {
    const m = meeting("2027-06-07", "11:00", "12:00", { scheduleVersion: 3 });
    const [item] = week(
      [m],
      [{ commitmentId: m.id, scheduleVersion: 2, hours: 1, date: "2027-06-07", rowLabel: "Meeting" }],
    );
    expect(item.added?.moved).toBe(true);
    expect(item.reason).toContain("time changed");
  });
});

describe("the note saved on the timesheet", () => {
  it("names the meeting and its time", () => {
    expect(calendarNoteText({ title: "Sprint planning", timeLabel: "09:30–10:30" })).toBe(
      "Sprint planning · 09:30–10:30",
    );
    expect(calendarNoteText({ title: "x".repeat(600), timeLabel: "All day" })).toHaveLength(500);
  });
});
