import {
  addDays,
  fromMinutes,
  type TimeEntry,
  type TimesheetProject,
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

export const SAMPLE_PROJECTS: TimesheetProject[] = [
  { id: "edu", code: "EDU", name: "EduTrack Learning Portal" },
  { id: "fit", code: "FIT", name: "FitPulse Member App" },
];

/**
 * Builds a past week's entries from hours per day: each day starts at 09:00
 * and the projects follow one after the other.
 */
function entriesFromHours(
  weekStart: string,
  plan: { projectId: string; note: string; hours: number[] }[],
): TimeEntry[] {
  const entries: TimeEntry[] = [];
  for (let day = 0; day < 5; day++) {
    let start = 9 * 60;
    for (const row of plan) {
      const minutes = Math.round((row.hours[day] ?? 0) * 60);
      if (minutes === 0) continue;
      entries.push({
        id: `${weekStart}-${row.projectId}-${day}`,
        projectId: row.projectId,
        date: addDays(weekStart, day),
        start: fromMinutes(start),
        end: fromMinutes(start + minutes),
        note: row.note,
      });
      start += minutes;
    }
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
        projectId: "edu",
        date: "2026-12-14",
        start: "09:00",
        end: "15:00",
        note: "Course list UI",
      },
      {
        id: "e2",
        projectId: "fit",
        date: "2026-12-14",
        start: "15:00",
        end: "17:00",
        note: "Stand-up, API",
      },
      {
        id: "e3",
        projectId: "edu",
        date: "2026-12-15",
        start: "09:00",
        end: "14:00",
        note: "Login page",
      },
      {
        id: "e4",
        projectId: "fit",
        date: "2026-12-15",
        start: "14:00",
        end: "17:00",
        note: "Profile API",
      },
      {
        id: "e5",
        projectId: "edu",
        date: "2026-12-16",
        start: "09:00",
        end: "12:30",
        note: "Login validation",
      },
      {
        id: "e6",
        projectId: "fit",
        date: "2026-12-17",
        start: "09:00",
        end: "11:00",
        note: "PR review",
      },
    ],
    meetings: [
      {
        id: "m1",
        title: "Sprint planning",
        date: "2026-12-16",
        start: "13:00",
        end: "14:00",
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
      { projectId: "edu", note: "Course list UI", hours: [6, 5, 6, 5, 0] },
      { projectId: "fit", note: "Profile API", hours: [2, 3, 2, 3, 0] },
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
      { projectId: "edu", note: "Quiz page", hours: [5, 6, 4.5, 6, 5] },
      { projectId: "fit", note: "Payments API", hours: [3, 2, 2, 2, 3] },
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
      { projectId: "edu", note: "Login redirect", hours: [8, 6, 8, 5, 6] },
      { projectId: "fit", note: "Sprint demo", hours: [0, 2, 0, 3, 2] },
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
      { projectId: "edu", note: "Project set-up", hours: [8, 8, 8, 8, 8] },
    ]),
    meetings: [],
  },
];
