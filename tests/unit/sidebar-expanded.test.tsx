// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { StrictMode, useRef } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOVER_OPEN_DELAY,
  NAV_INTRO_KEY,
  useSidebarExpanded,
} from "@/components/layout/use-sidebar-expanded";

function Sidebar({ pathname }: { pathname: string }) {
  const ref = useRef<HTMLElement>(null);
  const { expanded, sidebarProps } = useSidebarExpanded(ref, pathname);
  return (
    <>
      <button>Before</button>
      <aside
        ref={ref}
        data-testid="sidebar"
        data-open={expanded}
        {...sidebarProps}
      >
        <button>First</button>
        <button>Second</button>
      </aside>
      <button>Page</button>
    </>
  );
}

// StrictMode runs effects twice, as `npm run dev` does
function open(pathname: string) {
  const view = render(<Sidebar pathname={pathname} />, { wrapper: StrictMode });
  return {
    ...view,
    goTo: (next: string) => view.rerender(<Sidebar pathname={next} />),
  };
}

const sidebar = () => screen.getByTestId("sidebar");
const isOpen = () => sidebar().dataset.open === "true";
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

/** Moves keyboard focus, as Tab would */
function tabTo(name: string) {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Tab" });
  act(() => screen.getByRole("button", { name }).focus());
}

const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("hover", () => {
  it("opens after the delay and closes when the pointer leaves", () => {
    open("/timesheet");
    expect(isOpen()).toBe(false);

    fireEvent.pointerEnter(sidebar());
    wait(HOVER_OPEN_DELAY - 1);
    expect(isOpen()).toBe(false);
    wait(1);
    expect(isOpen()).toBe(true);

    fireEvent.pointerLeave(sidebar());
    expect(isOpen()).toBe(false);
  });

  it("stays closed when the pointer leaves before the delay is over", () => {
    open("/timesheet");
    fireEvent.pointerEnter(sidebar());
    wait(HOVER_OPEN_DELAY - 1);
    fireEvent.pointerLeave(sidebar());
    wait(1000);
    expect(isOpen()).toBe(false);
  });

  it("ignores taps on a touch screen", () => {
    open("/timesheet");
    // jsdom has no PointerEvent, so set the type on a plain event
    const enter = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(enter, "pointerType", { value: "touch" });
    fireEvent(sidebar(), enter);
    wait(1000);
    expect(isOpen()).toBe(false);
  });
});

describe("keyboard focus", () => {
  it("opens when focus moves in, stays open inside, closes when it leaves", () => {
    open("/timesheet");
    tabTo("Before");
    expect(isOpen()).toBe(false);
    tabTo("First");
    expect(isOpen()).toBe(true);
    tabTo("Second");
    expect(isOpen()).toBe(true);
    tabTo("Page");
    expect(isOpen()).toBe(false);
  });

  it("does not open for focus that came from a mouse click", () => {
    open("/timesheet");
    const first = screen.getByRole("button", { name: "First" });
    vi.spyOn(first, "matches").mockReturnValue(false); // not :focus-visible
    act(() => first.focus());
    expect(isOpen()).toBe(false);
  });
});

describe("Escape", () => {
  it("closes it and keeps focus, and Tab moves on without reopening it", () => {
    open("/timesheet");
    tabTo("First");
    pressEscape();
    expect(isOpen()).toBe(false);
    expect(document.activeElement?.textContent).toBe("First");

    tabTo("Second");
    expect(isOpen()).toBe(false);

    // Leaving and coming back opens it again
    tabTo("Page");
    tabTo("Second");
    expect(isOpen()).toBe(true);
  });

  it("keeps it closed after switching to another window and back", () => {
    open("/timesheet");
    tabTo("First");
    pressEscape();

    // The button stays the active element while the window is in the background
    const first = screen.getByRole("button", { name: "First" });
    fireEvent.blur(first);
    fireEvent.focus(first);
    expect(isOpen()).toBe(false);
    tabTo("Second");
    expect(isOpen()).toBe(false);
  });

  it("closes it while the pointer is over it", () => {
    open("/timesheet");
    fireEvent.pointerEnter(sidebar());
    wait(HOVER_OPEN_DELAY);
    pressEscape();
    expect(isOpen()).toBe(false);
  });

  it("leaves it open when a menu inside used the key", () => {
    open("/timesheet");
    tabTo("First");
    screen
      .getByRole("button", { name: "First" })
      .addEventListener("keydown", (event) => event.preventDefault());
    pressEscape();
    expect(isOpen()).toBe(true);
  });
});

describe("first visit to the dashboard", () => {
  it("is open in the server's HTML, on the dashboard only", () => {
    expect(renderToString(<Sidebar pathname="/dashboard" />)).toContain(
      'data-open="true"',
    );
    expect(renderToString(<Sidebar pathname="/timesheet" />)).toContain(
      'data-open="false"',
    );
  });

  it("starts open, and the next page load in the session starts closed", () => {
    const first = open("/dashboard");
    expect(isOpen()).toBe(true);
    expect(window.sessionStorage.getItem(NAV_INTRO_KEY)).not.toBeNull();

    first.unmount();
    open("/dashboard");
    expect(isOpen()).toBe(false);
  });

  it("closes on going to another page and stays closed on return", () => {
    const { goTo } = open("/dashboard");
    goTo("/timesheet");
    expect(isOpen()).toBe(false);
    goTo("/dashboard");
    expect(isOpen()).toBe(false);
  });

  it("closes on a press outside, but not inside", () => {
    open("/dashboard");
    fireEvent.pointerDown(screen.getByRole("button", { name: "First" }));
    expect(isOpen()).toBe(true);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Page" }));
    expect(isOpen()).toBe(false);
  });

  it("stays open when the pointer passes over it and leaves", () => {
    open("/dashboard");
    fireEvent.pointerEnter(sidebar());
    wait(HOVER_OPEN_DELAY);
    fireEvent.pointerLeave(sidebar());
    expect(isOpen()).toBe(true);
  });

  it("closes on Escape", () => {
    open("/dashboard");
    pressEscape();
    expect(isOpen()).toBe(false);
  });

  it("still works once when sessionStorage is blocked", () => {
    const blocked = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);

    const { goTo } = open("/dashboard");
    expect(isOpen()).toBe(true);
    goTo("/timesheet");
    goTo("/dashboard");
    expect(isOpen()).toBe(false);
  });
});

describe("going to another page", () => {
  it("closes under the pointer until it leaves and comes back", () => {
    const { goTo } = open("/timesheet");
    fireEvent.pointerEnter(sidebar());
    wait(HOVER_OPEN_DELAY);
    goTo("/projects");
    expect(isOpen()).toBe(false);
    goTo("/timesheet");
    expect(isOpen()).toBe(false);

    fireEvent.pointerLeave(sidebar());
    fireEvent.pointerEnter(sidebar());
    wait(HOVER_OPEN_DELAY);
    expect(isOpen()).toBe(true);
  });

  it("closes with focus inside", () => {
    const { goTo } = open("/timesheet");
    tabTo("First");
    goTo("/projects");
    expect(isOpen()).toBe(false);
  });

  it("cancels an opening that was still waiting", () => {
    const { goTo } = open("/timesheet");
    fireEvent.pointerEnter(sidebar());
    goTo("/projects");
    wait(1000);
    expect(isOpen()).toBe(false);
  });
});
