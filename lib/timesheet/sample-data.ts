import {
  BREAK_END,
  BREAK_START,
  addDays,
  fromMinutes,
  toMinutes,
  type TimeEntry,
  type TimesheetWeek,
} from "./week";

/*
 * SAMPLE DATA ONLY. The My timesheet page shows this until it is connected
 * to the database (Timesheet and TimesheetEntry in prisma/schema.prisma).
 * "Today" is fixed so the screen always looks the same while we build it.
 */

export const SAMPLE_TODAY = "2026-12-17";
/** Where the red "now" line sits on today's column */
export const SAMPLE_NOW = "14:30";
export const SAMPLE_CURRENT_WEEK = "2026-12-14";

/**
 * Builds a past week's entries from hours per day. Each day starts at 09:00,
 * the rows follow one after the other, and the break is skipped: anything
 * that would run into 12:30 carries on after 13:30.
 */
function entriesFromHours(
  weekStart: string,
  plan: { title: string; hours: number[] }[],
): TimeEntry[] {
  const breakStart = toMinutes(BREAK_START);
  const breakEnd = toMinutes(BREAK_END);
  const entries: TimeEntry[] = [];

  for (let day = 0; day < 5; day++) {
    let start = 9 * 60;
    plan.forEach((row, rowIndex) => {
      let minutesLeft = Math.round((row.hours[day] ?? 0) * 60);
      let part = 0;
      while (minutesLeft > 0) {
        if (start >= breakStart && start < breakEnd) start = breakEnd;
        // Stop at the break if this piece would run into it
        const end =
          start < breakStart
            ? Math.min(start + minutesLeft, breakStart)
            : start + minutesLeft;
        entries.push({
          id: `${weekStart}-${rowIndex}-${day}-${part}`,
          date: addDays(weekStart, day),
          start: fromMinutes(start),
          end: fromMinutes(end),
          title: row.title,
          note: "",
          source: "MANUAL",
        });
        minutesLeft -= end - start;
        start = end;
        part++;
      }
    });
  }
  return entries;
}

/** This week first, then older weeks, newest first */
export const SAMPLE_WEEKS: TimesheetWeek[] = [
  {
    weekStart: "2026-12-14",
    status: "DRAFT",
    statusLabel: "Draft",
    submittedNote: "Not submitted yet",
    decisionNote: "",
    entries: [
      {
        id: "e1",
        date: "2026-12-14",
        start: "09:00",
        end: "12:30",
        title: "EduTrack course list UI",
        note: "",
        source: "MANUAL",
      },
      {
        id: "e2",
        date: "2026-12-14",
        start: "13:30",
        end: "17:00",
        title: "FitPulse profile API",
        note: "Endpoints for editing the member profile",
        source: "MANUAL",
      },
      {
        id: "e3",
        date: "2026-12-15",
        start: "09:00",
        end: "12:30",
        title: "EduTrack login page",
        note: "",
        source: "MANUAL",
      },
      {
        id: "e4",
        date: "2026-12-15",
        start: "13:30",
        end: "17:00",
        title: "FitPulse profile API",
        note: "",
        source: "MANUAL",
      },
      {
        id: "e5",
        date: "2026-12-16",
        start: "09:00",
        end: "12:30",
        title: "EduTrack login validation",
        note: "",
        source: "MANUAL",
      },
      // Overlaps e5: two projects at the same time
      {
        id: "e6",
        date: "2026-12-16",
        start: "10:00",
        end: "11:00",
        title: "FitPulse code review",
        note: "Reviewed the payments PR while tests ran",
        source: "MANUAL",
      },
      {
        id: "e7",
        date: "2026-12-17",
        start: "09:00",
        end: "11:00",
        title: "FitPulse PR review",
        note: "",
        source: "MANUAL",
      },
    ],
    meetings: [
      {
        id: "m1",
        title: "Sprint planning",
        date: "2026-12-16",
        start: "14:00",
        end: "15:00",
        source: "Outlook",
      },
      {
        id: "m2",
        title: "Daily stand-up",
        date: "2026-12-17",
        start: "11:00",
        end: "11:30",
        source: "Teams",
      },
    ],
  },
  {
    // A past week that was never submitted, so it can still be edited
    weekStart: "2026-12-07",
    status: "DRAFT",
    statusLabel: "Not submitted",
    submittedNote: "Not submitted yet",
    decisionNote: "",
    entries: entriesFromHours("2026-12-07", [
      { title: "EduTrack course list UI", hours: [5, 4, 5, 4, 0] },
      { title: "FitPulse profile API", hours: [2, 3, 2, 3, 0] },
    ]),
    meetings: [],
  },
  {
    weekStart: "2026-11-30",
    status: "APPROVED",
    statusLabel: "Approved · Ruwan Perera",
    submittedNote: "Submitted Fri 4 Dec",
    decisionNote:
      "Approved on Mon 7 Dec. Note: Wed half day, medical appointment.",
    entries: entriesFromHours("2026-11-30", [
      { title: "EduTrack quiz page", hours: [5, 5, 3.5, 5, 5] },
      { title: "FitPulse payments API", hours: [2, 2, 0, 2, 2] },
    ]),
    meetings: [],
  },
  {
    weekStart: "2026-11-23",
    status: "APPROVED",
    statusLabel: "Approved after changes",
    submittedNote: "Resubmitted Mon 30 Nov",
    decisionNote:
      'Sent back once: "Please add a note for Thursday." Approved on Tue 1 Dec.',
    entries: entriesFromHours("2026-11-23", [
      { title: "EduTrack login redirect", hours: [7, 5, 7, 4, 5] },
      { title: "FitPulse sprint demo", hours: [0, 2, 0, 3, 2] },
    ]),
    meetings: [],
  },
  {
    weekStart: "2026-11-16",
    status: "APPROVED",
    statusLabel: "Approved · Ruwan Perera",
    submittedNote: "Submitted Fri 20 Nov",
    decisionNote: "Approved on Mon 23 Nov. No comments.",
    entries: entriesFromHours("2026-11-16", [
      { title: "EduTrack project set-up", hours: [7, 7, 7, 7, 7] },
    ]),
    meetings: [],
  },
];
