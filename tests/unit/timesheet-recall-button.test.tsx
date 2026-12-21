// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { startTransition, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recallWeek } from "@/app/(app)/timesheet/actions";
import { TimesheetScreen } from "@/app/(app)/timesheet/timesheet-screen";
import { Toaster } from "@/components/ui/toast";
import type { GridWeek } from "@/lib/timesheet/grid";
import { weekDates } from "@/lib/timesheet/week";

// The real actions need the database
vi.mock("@/app/(app)/timesheet/actions", () => ({
  recallWeek: vi.fn(),
}));
// Needs the Next.js router and the server, and isn't part of this test
vi.mock("@/components/layout/timesheet-alerts", () => ({
  TimesheetAlerts: () => null,
}));

const PENDING: GridWeek = {
  weekStart: "2026-12-14",
  timesheetId: "timesheet-1",
  submissionVersion: 3,
  canRecall: true,
  mode: "readonly",
  chip: "Pending Approval",
  sub: "",
  statusDetail: "",
  // Submit is only on for a week with hours in it
  groups: [
    {
      id: "internal",
      name: "Internal",
      sub: "",
      rows: [
        {
          id: "cat:MEETING",
          ref: { category: "MEETING" },
          source: null,
          key: null,
          title: "Meeting",
          sub: "",
          cells: weekDates("2026-12-14").map((date) => ({
            date,
            entryId: date,
            hours: 8,
            notes: [],
            returned: null,
          })),
        },
      ],
    },
  ],
  returnNotes: [],
  targetHours: 40,
  nonWorkingDays: [],
};
const DRAFT: GridWeek = {
  ...PENDING,
  canRecall: false,
  mode: "edit",
  chip: "Draft",
};

/** The draft week with this many hours on each of its days */
const draftOf = (hours: number): GridWeek => ({
  ...DRAFT,
  groups: DRAFT.groups.map((group) => ({
    ...group,
    rows: group.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => ({ ...cell, hours })),
    })),
  })),
});

type Result = Awaited<ReturnType<typeof recallWeek>>;
/**
 * Ends the recall: the page's new data comes with the action's answer. Every
 * test needs it, as React makes later transitions wait for an unfinished one.
 */
let finish: (result: Result, week: GridWeek) => Promise<void>;

function Page({ start = PENDING }: { start?: GridWeek }) {
  const [week, setWeek] = useState(start);
  vi.mocked(recallWeek).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = async (result, next) => {
          await act(async () => {
            startTransition(() => setWeek(next));
            resolve(result);
          });
          await waitFor(() => expect(button("Recalling…")).toBeNull());
        };
      }),
  );
  return (
    <>
      <TimesheetScreen
        currentWeekStart={week.weekStart}
        today="2026-12-14"
        now="09:00"
        weeks={[week]}
        taskOptions={[]}
        calendar={null}
        openWeek={week.weekStart}
        jira={{ status: "off" }}
      />
      <Toaster />
    </>
  );
}

const button = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  // Not in jsdom; the toast's glass watches its own size
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the Submit button", () => {
  it("can be used on a week that is short of its hours, with a note", () => {
    render(<Page start={draftOf(6.5)} />);
    const submit = button("Submit timesheet")!;
    expect(submit.hasAttribute("disabled")).toBe(false);
    expect(submit.hasAttribute("title")).toBe(false);
    expect(
      screen.getByText(
        "This week is 7 h 30 min short of 40 hours. You can still submit it.",
      ),
    ).toBeTruthy();
  });

  it("is off, without the note, on a week with no hours", () => {
    render(<Page start={draftOf(0)} />);
    expect(button("Submit timesheet")!.hasAttribute("disabled")).toBe(true);
    expect(screen.queryByText(/You can still submit it/)).toBeNull();
  });

  it("has no note on a week with its full hours", () => {
    render(<Page start={DRAFT} />);
    expect(button("Submit timesheet")!.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText(/You can still submit it/)).toBeNull();
  });
});

describe("the Recall button", () => {
  it("shows the progress itself, and nothing else does", async () => {
    render(<Page />);
    const recall = button("Recall")!;
    expect(button("Recalling…")).toBeNull();
    recall.focus();

    fireEvent.click(recall);

    expect(button("Recall")).toBeNull();
    expect(button("Recalling…")).toBe(recall);
    expect(screen.getAllByText("Recalling…")).toHaveLength(1);
    expect(recall.getAttribute("aria-busy")).toBe("true");
    expect(recall.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(recall);
    // The week's status doesn't change until the recall is done
    expect(screen.getByText("Submitted")).toBeTruthy();
    expect(screen.getByText("View Only · Pending Approval")).toBeTruthy();
    await finish({ ok: true }, DRAFT);
  });

  it("sends one recall when it is clicked twice", async () => {
    render(<Page />);
    const recall = button("Recall")!;
    fireEvent.click(recall);
    fireEvent.click(recall);
    await finish({ ok: true }, DRAFT);
    expect(recallWeek).toHaveBeenCalledOnce();
    expect(recallWeek).toHaveBeenCalledWith("timesheet-1", 3);
  });

  it("makes way for Submit when the week is recalled", async () => {
    render(<Page />);
    fireEvent.click(button("Recall")!);
    await finish({ ok: true }, DRAFT);

    expect(button("Recall")).toBeNull();
    expect(button("Recalling…")).toBeNull();
    expect(screen.queryByText("Submitted")).toBeNull();
    expect(button("Submit timesheet")).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByText("Submit timesheet"));
    expect(screen.getByText("Recalled. You can edit it again.")).toBeTruthy();
  });

  it("goes back to Recall with the error when it is refused", async () => {
    render(<Page />);
    fireEvent.click(button("Recall")!);
    await finish({ ok: false, error: "This timesheet changed." }, PENDING);

    const recall = button("Recall")!;
    expect(button("Recalling…")).toBeNull();
    expect(recall.hasAttribute("aria-busy")).toBe(false);
    expect(recall.hasAttribute("aria-disabled")).toBe(false);
    expect(screen.getByText("This timesheet changed.")).toBeTruthy();
  });
});
