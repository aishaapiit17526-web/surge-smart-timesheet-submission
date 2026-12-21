import { describe, expect, it } from "vitest";
import {
  MAX_DAY_HOURS,
  checkCell,
  clampHours,
  INTERNAL_CATEGORIES,
  hoursShortOfTarget,
  isInternalCategory,
  isLongDay,
  formatDuration,
  gridDayTotals,
  isQuarterHour,
  maxCellHours,
  notesSummary,
  weekOvertime,
  type GridGroup,
} from "@/lib/timesheet/grid";

describe("15-minute steps", () => {
  it("accepts whole quarter hours only", () => {
    expect(isQuarterHour(0)).toBe(true);
    expect(isQuarterHour(0.25)).toBe(true);
    expect(isQuarterHour(6.75)).toBe(true);
    expect(isQuarterHour(0.1)).toBe(false);
    expect(isQuarterHour(1.33)).toBe(false);
    expect(isQuarterHour(Number.NaN)).toBe(false);
  });

  it("rounds to the nearest step and stays between 0 and the limit", () => {
    expect(clampHours(1.3)).toBe(1.25);
    expect(clampHours(-1)).toBe(0);
    expect(clampHours(15)).toBe(MAX_DAY_HOURS);
    expect(clampHours(5, 3.5)).toBe(3.5);
  });

  it("writes durations the way people say them", () => {
    expect(formatDuration(6.25)).toBe("6 h 15 min");
    expect(formatDuration(0.5)).toBe("30 min");
    expect(formatDuration(8)).toBe("8 h");
  });
});

describe("a day never goes over 12 hours", () => {
  it("allows exactly 12 hours in a day", () => {
    expect(checkCell({ hours: 4, notes: [] }, 8)).toBeNull();
  });

  it("refuses a cell that takes the day over 12 hours", () => {
    expect(checkCell({ hours: 4.25, notes: [] }, 8)).toMatch(/12 hours/);
    expect(checkCell({ hours: 0.25, notes: [] }, 12)).toMatch(/already has 12 hours/);
    expect(checkCell({ hours: 13, notes: [] }, 0)).toMatch(/12 hours/);
  });

  it("works out how much a cell can still take", () => {
    expect(maxCellHours(8)).toBe(4);
    expect(maxCellHours(12)).toBe(0);
    expect(maxCellHours(0)).toBe(MAX_DAY_HOURS);
  });

  it("refuses hours that aren't 15-minute steps", () => {
    expect(checkCell({ hours: 1.1, notes: [] }, 0)).toMatch(/15-minute/);
    expect(checkCell({ hours: -1, notes: [] }, 0)).not.toBeNull();
  });
});

describe("notes on parts of the hours", () => {
  it("accepts notes that add up to the hours or less", () => {
    expect(
      checkCell(
        { hours: 6, notes: [{ hours: 2, text: "Spinner component" }] },
        0,
      ),
    ).toBeNull();
    expect(
      checkCell(
        {
          hours: 6,
          notes: [
            { hours: 2, text: "Spinner component" },
            { hours: 4, text: "Review fixes" },
          ],
        },
        0,
      ),
    ).toBeNull();
  });

  it("refuses notes that add up to more than the hours", () => {
    expect(
      checkCell({ hours: 1, notes: [{ hours: 1.5, text: "Too much" }] }, 0),
    ).toMatch(/more than/);
  });

  it("refuses empty notes and notes without hours", () => {
    expect(checkCell({ hours: 2, notes: [{ hours: 1, text: "  " }] }, 0)).not.toBeNull();
    expect(checkCell({ hours: 2, notes: [{ hours: 0, text: "x" }] }, 0)).not.toBeNull();
  });

  it("joins notes into one line for reviewers", () => {
    expect(
      notesSummary([
        { hours: 2, text: "Spinner component" },
        { hours: 0.5, text: "Stand-up" },
      ]),
    ).toBe("2 h: Spinner component; 30 min: Stand-up");
  });
});

describe("overtime", () => {
  it("only counts hours above the week's target (35 h)", () => {
    expect(weekOvertime([7, 7, 7, 7, 7])).toBe(0);
    expect(weekOvertime([8, 8, 8, 8, 8])).toBe(5);
    // One long day is not overtime when the week is under 35 hours
    expect(weekOvertime([10, 0, 0, 0, 0])).toBe(0);
    expect(weekOvertime([9, 0, 0, 0, 0])).toBe(0);
    // A short week (one holiday) has a lower target
    expect(weekOvertime([10, 8, 8, 8, 0], 28)).toBe(6);
  });

  it("marks a day over 10 hours as a long day", () => {
    expect(isLongDay(10)).toBe(false);
    expect(isLongDay(10.25)).toBe(true);
  });

  it("says how many hours a week is short of its target", () => {
    expect(hoursShortOfTarget(30, 35)).toBe(5);
    expect(hoursShortOfTarget(35, 35)).toBe(0);
    expect(hoursShortOfTarget(40, 35)).toBe(0);
    expect(hoursShortOfTarget(21, 21)).toBe(0);
  });

  it("no longer offers Admin, but still knows it", () => {
    expect(INTERNAL_CATEGORIES.map((c) => c.value)).toEqual(["MEETING", "TRAINING", "OTHER"]);
    expect(isInternalCategory("ADMIN")).toBe(true);
  });

  it("adds up each day across the rows", () => {
    const cell = (hours: number) => ({
      date: "2026-12-14",
      entryId: null,
      hours,
      notes: [],
      returned: null,
    });
    const groups: GridGroup[] = [
      {
        id: "internal",
        name: "Internal",
        sub: "",
        rows: [
          { id: "a", ref: null, source: null, key: null, title: "A", sub: "", cells: [1, 2, 0, 0, 0].map(cell) },
          { id: "b", ref: null, source: null, key: null, title: "B", sub: "", cells: [0.25, 0, 0, 0, 3].map(cell) },
        ],
      },
    ];
    expect(gridDayTotals(groups)).toEqual([1.25, 2, 0, 0, 3]);
  });
});
