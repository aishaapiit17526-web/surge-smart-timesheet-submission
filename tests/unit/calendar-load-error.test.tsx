// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CalendarApp } from "@/components/calendar/CalendarApp";
import { showToast } from "@/components/ui/toast";

vi.mock("@/components/ui/toast", () => ({ showToast: vi.fn() }));
vi.mock("@/components/calendar/Notifications", () => ({
  NotificationBell: () => null,
}));

const REFUSED = "You can't open this calendar.";
/** The views asked for, in order. Only the person's own calendar loads. */
let views: string[];

beforeEach(() => {
  views = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input, window.location.href);
    if (url.pathname.endsWith("/scopes")) {
      return Response.json({
        me: { id: "me", fullName: "Kasun Perera" },
        create: { PERSONAL: true, PROJECT: [], DEPARTMENT: [], COMPANY: false },
        viewing: [{ kind: "me", id: null, label: "My calendar" }],
      });
    }
    const view = url.searchParams.get("view")!;
    views.push(view);
    return view === "me"
      ? Response.json({ kind: "me", items: [] })
      : Response.json({ error: REFUSED, message: REFUSED }, { status: 403 });
  });
  window.history.replaceState(null, "", "/calendar?view=project:p1");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function openRefusedCalendar() {
  render(<CalendarApp />);
  await screen.findByRole("alert");
  // It goes back to the person's own calendar, and that has loaded
  await waitFor(() => {
    expect(views).toContain("me");
    expect(screen.getByRole("main").getAttribute("aria-busy")).toBe("false");
  });
}

it("shows a failed load on the page, also after it loads again by itself", async () => {
  await openRefusedCalendar();
  expect(window.location.search).toContain("view=me");
  expect(screen.getByRole("alert").textContent).toBe(REFUSED);
  expect(screen.getByRole("alert").className).toBe("sc-alert");
  expect(showToast).not.toHaveBeenCalled();
});

it.each(["Next period", "Month", "Project Commitments"])(
  "takes the error away when the person chooses %s",
  async (name) => {
    await openRefusedCalendar();
    fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.queryByRole("alert")).toBeNull();
  },
);
