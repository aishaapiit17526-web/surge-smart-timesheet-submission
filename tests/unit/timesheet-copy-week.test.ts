import { describe, expect, it } from "vitest";
import {
  copySummary,
  planCopy,
  previewCopy,
  type CopyChoice,
} from "@/lib/timesheet/copy-week";
import type {
  CellNote,
  GridRow,
  GridWeek,
  InternalCategory,
  TaskOption,
  TaskSource,
} from "@/lib/timesheet/grid";
import { weekDates } from "@/lib/timesheet/week";

// Synthetic weeks for the tests only
const OLDER = "2027-05-31";
const LAST = "2027-06-07";
const THIS = "2027-06-14";
const FRIDAY = "2027-06-18";

type Hours = number | { hours: number; notes: CellNote[] };

function row(
  weekStart: string,
  ref: GridRow["ref"],
  hours: Hours[],
  extra: Partial<GridRow> = {},
): GridRow {
  const id = ref?.taskId
    ? `task:${ref.taskId}`
    : ref
      ? `cat:${ref.category}`
      : "old:0";
  return {
    id,
    ref,
    source: ref?.taskId ? "JIRA" : null,
    key: null,
    title: id,
    sub: "",
    cells: weekDates(weekStart).map((date, day) => {
      const cell = hours[day] ?? 0;
      const total = typeof cell === "number" ? cell : cell.hours;
      return {
        date,
        entryId: total > 0 ? `${id}|${date}` : null,
        hours: total,
        notes: typeof cell === "number" ? [] : cell.notes,
        returned: null,
      };
    }),
    ...extra,
  };
}

const task = (
  weekStart: string,
  taskId: string,
  hours: Hours[],
  source: TaskSource = "JIRA",
) => row(weekStart, { taskId }, hours, { source });
const internal = (
  weekStart: string,
  category: InternalCategory,
  hours: Hours[],
) => row(weekStart, { category }, hours);

function week(
  weekStart: string,
  rows: GridRow[],
  extra: Partial<GridWeek> = {},
): GridWeek {
  const projectRows = rows.filter((item) => item.ref?.taskId);
  const otherRows = rows.filter((item) => !item.ref?.taskId);
  return {
    weekStart,
    timesheetId: null,
    submissionVersion: 0,
    canRecall: false,
    mode: "edit",
    chip: "Draft",
    sub: "",
    statusDetail: "",
    groups: [
      { id: "project:p1", name: "Example", sub: "", rows: projectRows },
      { id: "internal", name: "Internal", sub: "", rows: otherRows },
    ].filter((group) => group.rows.length > 0),
    returnNotes: [],
    targetHours: 40,
    nonWorkingDays: [],
    ...extra,
  };
}

const option = (
  taskId: string,
  extra: Partial<TaskOption> = {},
): TaskOption => ({
  taskId,
  key: null,
  title: taskId,
  projectId: "p1",
  projectName: "Example",
  ...extra,
});
const OPTIONS = [option("a"), option("b"), option("c")];

/** Plans a copy to THIS on its Friday, from the given earlier weeks */
function plan(
  here: GridWeek,
  earlier: GridWeek[],
  choice: CopyChoice = { taskIds: [], hours: true },
  { options = OPTIONS, today = FRIDAY } = {},
) {
  return planCopy(here, [here, ...earlier], options, today, choice);
}
const filled = (result: ReturnType<typeof plan>) =>
  result?.cells.map(
    (cell) => `${cell.rowId} ${cell.date.slice(-2)} ${cell.hours}`,
  );

describe("which hours are copied", () => {
  it("fills empty cells and never changes one that has hours", () => {
    const result = plan(week(THIS, [task(THIS, "a", [0, 2])]), [
      week(LAST, [task(LAST, "a", [8, 8, 4])]),
    ]);
    expect(filled(result)).toEqual(["task:a 14 8", "task:a 16 4"]);
    expect(result?.totalHours).toBe(12);
  });

  it("copies nothing when hours isn't chosen", () => {
    const result = plan(
      week(THIS, [task(THIS, "a", [])]),
      [week(LAST, [task(LAST, "a", [8])])],
      { taskIds: [], hours: false },
    );
    expect(result?.cells).toEqual([]);
  });

  it("skips days after today", () => {
    const result = plan(
      week(THIS, [task(THIS, "a", [])]),
      [week(LAST, [task(LAST, "a", [1, 1, 1, 1, 1])])],
      undefined,
      { today: "2027-06-15" },
    );
    expect(filled(result)).toEqual(["task:a 14 1", "task:a 15 1"]);
  });

  it("skips non-working days", () => {
    const here = week(THIS, [task(THIS, "a", [])], {
      nonWorkingDays: [{ date: "2027-06-15", names: ["Example day"] }],
    });
    const result = plan(here, [week(LAST, [task(LAST, "a", [1, 1, 1])])]);
    expect(filled(result)).toEqual(["task:a 14 1", "task:a 16 1"]);
  });

  it("skips meetings: the Meeting row and tasks from the calendar", () => {
    const result = plan(
      week(THIS, [
        internal(THIS, "MEETING", []),
        internal(THIS, "ADMIN", []),
        task(THIS, "b", [], "CALENDAR"),
      ]),
      [
        week(LAST, [
          internal(LAST, "MEETING", [2]),
          internal(LAST, "ADMIN", [1]),
          task(LAST, "b", [3], "CALENDAR"),
          task(LAST, "c", [3], "CALENDAR"),
        ]),
      ],
    );
    expect(filled(result)).toEqual(["cat:ADMIN 14 1"]);
    expect(result?.missingTasks).toEqual([]);
  });

  it("leaves out the part of a cell that came from the calendar", () => {
    const result = plan(week(THIS, [internal(THIS, "TRAINING", [])]), [
      week(LAST, [
        internal(LAST, "TRAINING", [
          {
            hours: 3,
            notes: [{ hours: 1, text: "Course", commitmentId: "m1" }],
          },
          {
            hours: 1,
            notes: [{ hours: 1, text: "Course", commitmentId: "m2" }],
          },
        ]),
      ]),
    ]);
    expect(filled(result)).toEqual(["cat:TRAINING 14 2"]);
  });

  it("skips entries from the old calendar", () => {
    const earlier = week(LAST, [
      row(LAST, null, [8]),
      internal(LAST, "ADMIN", [0, 1]),
    ]);
    expect(
      filled(plan(week(THIS, [internal(THIS, "ADMIN", [])]), [earlier])),
    ).toEqual(["cat:ADMIN 15 1"]);
  });

  it("leaves out a whole cell that would take its day over 12 hours", () => {
    const result = plan(
      week(THIS, [
        task(THIS, "a", []),
        task(THIS, "b", []),
        internal(THIS, "ADMIN", []),
        internal(THIS, "OTHER", [5]),
      ]),
      [
        week(LAST, [
          task(LAST, "a", [4]),
          task(LAST, "b", [4]),
          internal(LAST, "ADMIN", [3]),
        ]),
      ],
    );
    expect(filled(result)).toEqual(["task:a 14 4", "cat:ADMIN 14 3"]);
  });
});

describe("which tasks are offered", () => {
  const earlier = week(LAST, [
    task(LAST, "a", [2]),
    task(LAST, "b", [3]),
    task(LAST, "c", []),
  ]);

  it("offers tasks with hours that aren't in this week yet", () => {
    const result = plan(week(THIS, [task(THIS, "a", [])]), [earlier]);
    expect(result?.missingTasks.map((item) => item.taskId)).toEqual(["b"]);
  });

  it("doesn't offer or fill closed tasks and tasks of projects the person left", () => {
    const result = plan(
      week(THIS, [task(THIS, "a", [])]),
      [earlier],
      undefined,
      {
        options: [option("c")],
      },
    );
    expect(result).toBeNull();
  });

  it("copies the hours of an added task, but not of one that isn't chosen", () => {
    const here = week(THIS, []);
    expect(
      filled(plan(here, [earlier], { taskIds: ["b"], hours: true })),
    ).toEqual(["task:b 14 3"]);
    expect(filled(plan(here, [earlier]))).toEqual([]);
  });

  it("ignores a chosen task that isn't offered", () => {
    const result = plan(week(THIS, [task(THIS, "a", [])]), [earlier], {
      taskIds: ["a", "c", "unknown"],
      hours: false,
    });
    expect(result?.tasks).toEqual([]);
  });
});

describe("which week it copies from", () => {
  const here = week(THIS, [task(THIS, "a", [])]);
  const older = week(OLDER, [task(OLDER, "a", [6])]);

  it("uses last week when it has hours", () => {
    const result = plan(here, [older, week(LAST, [task(LAST, "a", [2])])]);
    expect(result?.sourceWeekStart).toBe(LAST);
  });

  it("goes further back when last week has nothing to copy", () => {
    const onlyMeetings = week(LAST, [
      task(LAST, "a", []),
      internal(LAST, "MEETING", [2]),
    ]);
    const result = plan(here, [onlyMeetings, older]);
    expect(result?.sourceWeekStart).toBe(OLDER);
    expect(filled(result)).toEqual(["task:a 14 6"]);
  });

  it("has nothing to copy without an earlier week with hours", () => {
    expect(plan(here, [week(LAST, [])])).toBeNull();
    const later = week("2027-06-21", [task("2027-06-21", "a", [5])]);
    expect(plan(here, [later])).toBeNull();
  });
});

describe("the preview", () => {
  it("shows added tasks in their place and the hours without notes", () => {
    const options = [
      option("a", { key: "EX-2" }),
      option("b", { key: "EX-10" }),
      option("c", { key: "AB-1", projectId: "p0", projectName: "Another" }),
    ];
    const keyed = (
      weekStart: string,
      id: string,
      key: string,
      hours: Hours[],
    ) => ({
      ...task(weekStart, id, hours),
      key,
    });
    const here = week(THIS, [
      keyed(THIS, "x", "EX-3", []),
      internal(THIS, "ADMIN", []),
    ]);
    const note = { hours: 1, notes: [{ hours: 1, text: "Did a thing" }] };
    const result = plan(
      here,
      [
        week(LAST, [
          keyed(LAST, "a", "EX-2", [2]),
          keyed(LAST, "b", "EX-10", [3]),
          keyed(LAST, "c", "AB-1", [1]),
          internal(LAST, "ADMIN", [note]),
        ]),
      ],
      { taskIds: ["a", "b", "c"], hours: true },
      { options },
    )!;
    const groups = previewCopy(here, result);

    expect(groups.map((group) => group.name)).toEqual([
      "Another",
      "Example",
      "Internal",
    ]);
    expect(groups[1].rows.map((item) => item.key)).toEqual([
      "EX-2",
      "EX-3",
      "EX-10",
    ]);
    expect(groups[1].rows[0].sub).toBe("Will be added");
    expect(groups[1].rows[0].cells[0].hours).toBe(2);
    expect(groups[2].rows[0].cells[0]).toMatchObject({ hours: 1, notes: [] });
    // The week itself is unchanged
    expect(here.groups[0].rows).toHaveLength(1);
    expect(here.groups[1].rows[0].cells[0].hours).toBe(0);
  });

  it("says what will be copied", () => {
    const here = week(THIS, [internal(THIS, "ADMIN", [])]);
    const earlier = [
      week(LAST, [
        task(LAST, "a", [2.5]),
        task(LAST, "b", [3]),
        internal(LAST, "ADMIN", [1]),
      ]),
    ];
    const summary = (choice: CopyChoice) =>
      copySummary(plan(here, earlier, choice)!);
    expect(summary({ taskIds: ["a", "b"], hours: true })).toBe(
      "2 tasks, 6.5 h",
    );
    expect(summary({ taskIds: ["a"], hours: false })).toBe("1 task");
    expect(summary({ taskIds: [], hours: true })).toBe("1 h");
    expect(summary({ taskIds: [], hours: false })).toBe("");
  });
});
