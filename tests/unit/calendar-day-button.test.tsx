// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarApp } from "@/components/calendar/CalendarApp";
import { colomboDateKey, shiftPeriod } from "@/lib/calendar/time";

vi.mock("@/components/calendar/Notifications", () => ({
  NotificationBell: () => null,
}));

const today = colomboDateKey(new Date());
const otherDate = shiftPeriod(today, "day", 1);

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (input: string) =>
    Response.json(
      input.includes("/scopes")
        ? {
            me: { id: "me", fullName: "Kasun Perera" },
            create: {
              PERSONAL: true,
              PROJECT: [],
              DEPARTMENT: [],
              COMPANY: false,
            },
            viewing: [{ kind: "me", label: "My calendar" }],
          }
        : { kind: "me", items: [] },
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openCalendar(mode: string, date: string) {
  window.history.replaceState(null, "", `/calendar?mode=${mode}&date=${date}`);
  render(<CalendarApp />);
  await screen.findByRole("main");
  await waitFor(() =>
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false"),
  );
}

const inUrl = (name: string) =>
  new URLSearchParams(window.location.search).get(name);

describe.each(["day", "workweek", "month"])("in the %s view", (mode) => {
  it("says Today for today's date", async () => {
    await openCalendar(mode, today);
    expect(screen.getByRole("button", { name: "Today" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Day" })).toBeNull();
  });

  it("says Day for another date, and opens that date", async () => {
    await openCalendar(mode, otherDate);
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Day" }));

    const button = screen.getByRole("button", { name: "Day" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(inUrl("mode")).toBe("day");
    expect(inUrl("date")).toBe(otherDate);
  });

  it("has no way back to today beside the arrows and the date picker", async () => {
    await openCalendar(mode, otherDate);
    expect(screen.queryByText(/back to today/i)).toBeNull();
  });
});

it("changes with the arrows", async () => {
  await openCalendar("day", today);
  fireEvent.click(screen.getByRole("button", { name: "Next period" }));
  expect(screen.getByRole("button", { name: "Day" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Previous period" }));
  expect(screen.getByRole("button", { name: "Today" })).toBeTruthy();
});
