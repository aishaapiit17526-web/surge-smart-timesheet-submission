// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeToast,
  setToastButton,
  showToast,
  Toaster,
  type ToastContent,
} from "@/components/ui/toast";

/** The toast, unless it is closing */
const toast = () =>
  document.querySelector<HTMLElement>(".toast:not([data-closing])");
const close = () => screen.getByRole("button", { name: "Close" });

function show(content: ToastContent): number {
  let id = 0;
  act(() => {
    id = showToast(content);
  });
  return id;
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function setTabHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: hidden,
  });
  fireEvent(document, new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  // Not in jsdom; the toast's glass watches its own size
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <>
      <main id="main-content" tabIndex={-1}>
        <button type="button">On the page</button>
      </main>
      <Toaster />
    </>,
  );
});

afterEach(() => {
  // Leaves no toast for the next test
  fireEvent(window, new Event("pagehide"));
  Reflect.deleteProperty(document, "hidden");
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a toast", () => {
  it("shows its text in a status area that was already there", () => {
    const area = screen.getByRole("status");
    expect(area.textContent).toBe("");
    show({ text: "Changes saved" });
    expect(screen.getByRole("status")).toBe(area);
    expect(area.textContent).toBe("Changes saved");
  });

  it("closes by itself after 5 seconds", () => {
    show({ text: "Changes saved" });
    wait(4900);
    expect(toast()).not.toBeNull();
    wait(100);
    expect(toast()).toBeNull();
  });

  it("stops the time while the mouse is over it", () => {
    show({ text: "Changes saved" });
    wait(3000);
    fireEvent.pointerEnter(toast()!);
    wait(20_000);
    expect(toast()).not.toBeNull();

    // Goes on with the 2 seconds that were left
    fireEvent.pointerLeave(toast()!);
    wait(1900);
    expect(toast()).not.toBeNull();
    wait(100);
    expect(toast()).toBeNull();
  });

  it("stops the time while the focus is in it", () => {
    show({ text: "Changes saved" });
    act(() => close().focus());
    wait(20_000);
    expect(toast()).not.toBeNull();

    act(() => screen.getByText("On the page").focus());
    wait(5000);
    expect(toast()).toBeNull();
  });

  it("stops the time while the browser tab is hidden", () => {
    show({ text: "Changes saved" });
    setTabHidden(true);
    wait(20_000);
    expect(toast()).not.toBeNull();
    setTabHidden(false);
    wait(5000);
    expect(toast()).toBeNull();
  });

  it("stays while it has a button, and closes once that is gone", () => {
    const recall = vi.fn();
    const id = show({
      text: "Submitted for approval",
      button: { label: "Recall", onClick: recall },
    });
    wait(60_000);
    fireEvent.click(screen.getByRole("button", { name: "Recall" }));
    expect(recall).toHaveBeenCalledOnce();

    act(() => setToastButton(id, undefined));
    expect(screen.queryByRole("button", { name: "Recall" })).toBeNull();
    wait(5000);
    expect(toast()).toBeNull();
  });

  it("is replaced by a new one, which gets its own 5 seconds", () => {
    const first = show({ text: "Commitment updated" });
    wait(4000);
    show({ text: "Reminders updated" });
    expect(screen.queryByText("Commitment updated")).toBeNull();

    act(() => closeToast(first)); // Not the one that shows now
    wait(4900);
    expect(toast()!.textContent).toBe("Reminders updated");
    wait(100);
    expect(toast()).toBeNull();
  });

  it("plays and is announced again when the text is the same", () => {
    show({ text: "Changes saved" });
    const first = toast();
    show({ text: "Changes saved" });
    expect(toast()).not.toBe(first);
    expect(screen.getAllByText("Changes saved")).toHaveLength(1);
  });

  it("never takes the focus, and gives it back when it is closed", () => {
    const button = screen.getByText("On the page");
    button.focus();
    show({ text: "Changes saved" });
    expect(document.activeElement).toBe(button);

    act(() => close().focus());
    fireEvent.click(close());
    expect(toast()).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("moves the focus to the page when it came from something that is gone", () => {
    const button = screen.getByText("On the page");
    button.focus();
    show({ text: "Changes saved" });
    act(() => close().focus());
    button.setAttribute("disabled", "");
    fireEvent.click(close());
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("lets the page move the focus when it wants to", () => {
    const onClose = vi.fn();
    show({ text: "Copied from last week", onClose });
    fireEvent.click(close());
    expect(onClose).toHaveBeenCalledOnce();
    expect(toast()).toBeNull();
  });
});
