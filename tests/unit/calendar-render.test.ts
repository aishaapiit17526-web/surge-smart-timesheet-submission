// Render smoke tests: the views and form render real markup from fixture data
// (no database, no network). Interactive behaviour still needs browser testing.
import { createElement as h } from "react";
import { renderToString as render } from "react-dom/server";
// React separates adjacent text with <!-- --> comments in SSR output.
const renderToString = (el: Parameters<typeof render>[0]) =>
  render(el).replace(/<!-- -->/g, "");
import { describe, expect, it } from "vitest";
import {
  MonthGrid,
  TeamGrid,
  TimeGrid,
  blockLayout,
} from "@/components/calendar/CalendarViews";
import { CommitmentForm } from "@/components/calendar/CommitmentForm";
import type { Item, Scopes } from "@/components/calendar/api";
import { colomboLocalToUtc, workWeekKeys } from "@/lib/calendar/time";

const at = (d: string, t: string) => colomboLocalToUtc(d, t).toISOString();
const item = (o: Partial<Item>): Item => ({
  id: "c1",
  busy: false,
  category: "PROJECT",
  title: "Sprint review",
  start: at("2026-12-17", "14:00"),
  end: at("2026-12-17", "15:00"),
  allDay: false,
  reservesWholeDay: false,
  scopeName: "EduTrack",
  ...o,
});
const noop = () => {};

describe("calendar views render", () => {
  const days = workWeekKeys("2026-12-17");
  it("work week grid shows commitments, today and the current-time line", () => {
    const html = renderToString(
      h(TimeGrid, {
        days,
        today: "2026-12-17",
        now: new Date(at("2026-12-17", "11:30")),
        onOpen: noop,
        items: [
          item({}),
          item({
            id: "c2",
            category: "PERSONAL",
            title: "Study time",
            start: at("2026-12-15", "13:00"),
            end: at("2026-12-15", "14:30"),
            scopeName: null,
          }),
          item({
            id: "c3",
            title: "Stand-up",
            start: at("2026-12-16", "10:00"),
            end: at("2026-12-16", "10:15"),
            myStatus: "PENDING",
          }),
          item({
            id: "c4",
            category: "COMPANY",
            title: "Year wrap-up",
            allDay: true,
            start: at("2026-12-18", "00:00"),
            end: at("2026-12-19", "00:00"),
            scopeName: null,
          }),
        ],
      }),
    );
    // The chip shows the title alone; the project name stays in the tooltip,
    // the accessible name and the details dialog.
    expect(html).not.toContain("Sprint review · EduTrack");
    expect(html).toContain('title="Sprint review, 14:00 – 15:00, EduTrack"');
    expect(html).toContain(
      'aria-label="Sprint review, 14:00 – 15:00, EduTrack"',
    );
    expect(html).toContain('data-cat="PERSONAL"');
    // 90 minutes: two title lines with the time on its own row
    expect(html).toContain(
      '<span class="sc-ev-title">Study time</span><span class="sc-ev-time">13:00 – 14:30</span>',
    );
    // 15 minutes: same chip, one line, start time first, less padding
    expect(html).toContain('class="sc-ev sc-tight"');
    expect(html).toContain('<span class="sc-ev-time">10:00</span>Stand-up');
    expect(html).toContain('data-status="PENDING"');
    expect(html).toContain("sc-now");
    expect(html).toContain('aria-current="date"');
    expect(html).toContain("Year wrap-up");
  });
  it("month grid caps a busy day and links to day view", () => {
    const many = Array.from({ length: 5 }, (_, i) =>
      item({
        id: `m${i}`,
        start: at("2026-12-17", `1${i}:00`),
        end: at("2026-12-17", `1${i}:30`),
      }),
    );
    const html = renderToString(
      h(MonthGrid, {
        date: "2026-12-17",
        today: "2026-12-17",
        items: many,
        onOpen: noop,
        onPickDay: noop,
      }),
    );
    expect(html).toContain("+2 more");
    expect(html).toContain('data-today="true"');
  });
  it("team grid shows Busy blocks without titles", () => {
    const html = renderToString(
      h(TeamGrid, {
        days,
        today: "2026-12-17",
        onOpen: noop,
        onPerson: noop,
        onAdd: noop,
        rows: [
          {
            id: "e1",
            fullName: "Kavindu Silva",
            jobTitle: "QA Engineer",
            projectRole: null,
          },
        ],
        items: {
          e1: [
            item({
              id: null,
              busy: true,
              category: null,
              title: "Busy",
              scopeName: null,
            }),
          ],
        },
      }),
    );
    expect(html).toContain("Kavindu Silva");
    expect(html).toContain('data-cat="BUSY"');
    expect(html).toContain("+ Add");
  });
});

describe("commitment form renders", () => {
  const scopes: Scopes = {
    me: { id: "me", fullName: "Test User", jobTitle: "PM" },
    viewing: [{ kind: "me", label: "My calendar" }],
    create: {
      PERSONAL: true,
      PROJECT: [{ id: "p1", name: "EduTrack" }],
      DEPARTMENT: [],
      COMPANY: false,
    },
    workProjects: [],
    isItAdmin: false,
  };
  it("offers only permitted types, the whole-day toggle and a default 1-hour reminder", () => {
    const html = renderToString(
      h(CommitmentForm, {
        scopes,
        seed: {
          category: "PERSONAL",
          date: "2026-12-18",
          startTime: "16:00",
          endTime: "17:00",
        },
        onClose: noop,
        onSaved: noop,
      }),
    );
    expect(html).toContain("Create new commitment");
    expect(html).toContain(">Project<");
    expect(html).not.toContain(">Company<");
    expect(html).toContain("1 hour before");
    expect(html).not.toContain("Add to calendars of"); // personal: no participants
  });
});

describe("event chip layout", () => {
  it("fits title lines to the block height", () => {
    expect(blockLayout(22)).toEqual({ lines: 1, stacked: false, tight: true }); // 15 min
    expect(blockLayout(24)).toEqual({ lines: 1, stacked: false, tight: true }); // 30 min
    expect(blockLayout(37)).toEqual({ lines: 2, stacked: false, tight: true }); // 45 min
    expect(blockLayout(50)).toEqual({ lines: 2, stacked: false, tight: false }); // 60 min
    expect(blockLayout(76)).toEqual({ lines: 2, stacked: true, tight: false }); // 90 min
  });
});

describe("non-working days in the calendar", () => {
  // Synthetic test date and names, not official holidays
  const holiday = {
    date: "2026-12-16",
    names: ["Test holiday", "Test Poya"],
    types: ["PUBLIC" as const, "POYA" as const],
  };
  it("shows them in the all-day row and the month grid as markers, not commitments", () => {
    for (const html of [
      renderToString(
        h(TimeGrid, {
          days: workWeekKeys("2026-12-17"),
          today: "2026-12-17",
          now: new Date(at("2026-12-17", "11:30")),
          onOpen: noop,
          items: [],
          nonWorkingDays: [holiday],
        }),
      ),
      renderToString(
        h(MonthGrid, {
          date: "2026-12-17",
          today: "2026-12-17",
          onOpen: noop,
          onPickDay: noop,
          items: [],
          nonWorkingDays: [holiday],
        }),
      ),
    ]) {
      expect(html).toContain('class="sc-holiday"');
      expect(html).toContain("Test holiday · Test Poya");
      expect(html).toContain("Public holiday, Poya day: ");
      expect(html).not.toMatch(/<button[^>]*sc-holiday/);
      expect(html).not.toContain("sc-ev");
    }
  });
});
