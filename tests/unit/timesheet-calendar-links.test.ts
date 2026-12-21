import { describe, expect, it } from "vitest";
import { keepCalendarLinks } from "@/lib/timesheet/calendar-links";

const saved = [
  { commitmentId: "c1", scheduleVersion: 2 },
  { commitmentId: null, scheduleVersion: null },
];

describe("keeping calendar links when a cell is saved", () => {
  it("keeps the link and schedule version of a note that had one", () => {
    const notes = keepCalendarLinks(
      [{ hours: 1, text: "Sprint planning, renamed", commitmentId: "c1" }],
      saved,
    );
    expect(notes).toEqual([
      { hours: 1, text: "Sprint planning, renamed", commitmentId: "c1", scheduleVersion: 2 },
    ]);
  });

  it("drops an id the cell never had, so a link can't be made up", () => {
    const notes = keepCalendarLinks(
      [{ hours: 1, text: "Forged", commitmentId: "someone-elses-meeting" }],
      saved,
    );
    expect(notes[0].commitmentId).toBeNull();
    expect(notes[0].scheduleVersion).toBeNull();
  });

  it("uses each saved link once", () => {
    const notes = keepCalendarLinks(
      [
        { hours: 1, text: "First", commitmentId: "c1" },
        { hours: 0.5, text: "Copy", commitmentId: "c1" },
      ],
      saved,
    );
    expect(notes.map((note) => note.commitmentId)).toEqual(["c1", null]);
  });

  it("leaves ordinary notes and removed links alone", () => {
    expect(keepCalendarLinks([{ hours: 2, text: "Code review" }], saved)).toEqual([
      { hours: 2, text: "Code review", commitmentId: null, scheduleVersion: null },
    ]);
    // The calendar note was removed in the editor: nothing brings it back
    expect(keepCalendarLinks([], saved)).toEqual([]);
  });

  it("ignores ids that aren't text", () => {
    const notes = keepCalendarLinks(
      [{ hours: 1, text: "x", commitmentId: 42 as unknown as string }],
      [{ commitmentId: "42", scheduleVersion: 1 }],
    );
    expect(notes[0].commitmentId).toBeNull();
  });
});
