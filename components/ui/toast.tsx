"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CrossIcon, TickIcon, UndoIcon } from "@/components/layout/icons";
import { useGlassLens } from "./glass-lens";

/*
 * The toast: a short message at the bottom right after something worked.
 * Any page calls showToast(); the one <Toaster /> in the app's layout shows
 * it, so it stays when the page refreshes or sends the person on to another.
 * Errors are never toasts: they stay next to the problem.
 */

export interface ToastContent {
  text: string;
  /** An arrow turning back instead of the green tick */
  undone?: boolean;
  /** With a button, the toast stays until it is closed */
  button?: ToastButton;
  /**
   * The person closed it. The page then moves the focus itself; otherwise it
   * goes back to where it was before the toast.
   */
  onClose?: () => void;
}

interface ToastButton {
  label: string;
  onClick: () => void;
}

interface Toast extends ToastContent {
  id: number;
  /** A pop-up dialog is still closing */
  waiting: boolean;
  closing: boolean;
}

// ---------------------------------------------------------------------------
// The one toast that is showing
// ---------------------------------------------------------------------------

let current: Toast | null = null;
let lastId = 0;
const listeners = new Set<() => void>();

function setCurrent(toast: Toast | null) {
  current = toast;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Shows a toast in place of the one there is, and returns its id */
export function showToast(content: ToastContent): number {
  lastId += 1;
  setCurrent({
    ...content,
    id: lastId,
    waiting: isDialogOpen(),
    closing: false,
  });
  return lastId;
}

/**
 * While a pop-up dialog is open, the browser hides the rest of the page from
 * screen readers, so they would miss a toast.
 */
function isDialogOpen(): boolean {
  return [...document.querySelectorAll("dialog[open]")].some(
    // Not one on a page that is hidden
    (dialog) => dialog.getClientRects().length > 0,
  );
}

/** Closes this toast, if it is still the one showing */
export function closeToast(id: number) {
  if (current?.id === id && !current.closing) {
    setCurrent({ ...current, closing: true });
  }
}

/** Adds, changes or takes away the button of this toast */
export function setToastButton(id: number, button: ToastButton | undefined) {
  if (current?.id === id) setCurrent({ ...current, button });
}

function removeToast(id: number) {
  if (current?.id === id) setCurrent(null);
}

// ---------------------------------------------------------------------------
// How it looks and behaves
// ---------------------------------------------------------------------------

const OPEN_FOR_MS = 5000;
const MIN_WIDTH = 344;
const MAX_WIDTH = 440;
const HEIGHT = 52;

/** In the app's layout, once */
export function Toaster() {
  const toast = useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
  const [size, setSize] = useState({ width: MIN_WIDTH, height: HEIGHT });
  const lens = useGlassLens({ ...size, radius: 26, rim: 17 });

  const waitingId = toast?.waiting ? toast.id : null;
  useEffect(() => {
    if (waitingId === null) return;
    const timer = setInterval(() => {
      if (current?.id === waitingId && !isDialogOpen()) {
        setCurrent({ ...current, waiting: false });
      }
    }, 50);
    return () => clearInterval(timer);
  }, [waitingId]);

  // The browser can keep a whole page and bring it back with Back
  useEffect(() => {
    const clear = () => setCurrent(null);
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);

  return (
    <>
      {lens.filters}
      {/* Always on the page, so screen readers announce what appears in it */}
      <div role="status" className="toast-area">
        {toast && !toast.waiting && (
          <ToastBox
            key={toast.id}
            toast={toast}
            width={size.width}
            onSize={setSize}
            glass={lens.glass}
          />
        )}
      </div>
    </>
  );
}

function ToastBox({
  toast,
  width,
  onSize,
  glass,
}: {
  toast: Toast;
  width: number;
  onSize: (size: { width: number; height: number }) => void;
  glass: ReturnType<typeof useGlassLens>["glass"];
}) {
  const { id, text, undone, button, onClose, closing } = toast;
  const box = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // Where the focus was before it moved into the toast
  const cameFrom = useRef<Element | null>(null);

  // As wide as its text on one line, between the two limits
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    element.style.width = "max-content";
    // One more, as the real width can be a part of a pixel wider
    const wanted = element.offsetWidth + 1;
    const next = Math.min(Math.max(wanted, MIN_WIDTH), MAX_WIDTH);
    element.style.width = `min(${next}px, calc(100vw - 48px))`;
    const height = Math.max(element.offsetHeight, HEIGHT);
    element.style.width = "";
    onSize({ width: next, height });
  }, [text, button?.label, onSize]);

  // Closes by itself, but not under the mouse, while the focus is in it, or
  // while the person is in another tab
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const tabHidden = useSyncExternalStore(
    subscribeToTab,
    () => document.hidden,
    () => false,
  );
  const timeLeft = useRef(OPEN_FOR_MS);
  const counting = !button && !closing && !hovered && !focused && !tabHidden;
  useEffect(() => {
    if (!counting) return;
    const start = performance.now();
    const timer = setTimeout(() => closeToast(id), timeLeft.current);
    return () => {
      clearTimeout(timer);
      timeLeft.current -= performance.now() - start;
    };
  }, [counting, id]);

  // A new toast can replace this one while the focus is still in it
  useLayoutEffect(() => {
    const element = box.current;
    return () => {
      if (element?.contains(document.activeElement)) {
        returnFocus(cameFrom.current);
      }
    };
  }, []);

  function closeByPerson() {
    if (onClose) onClose();
    else if (box.current?.contains(document.activeElement)) {
      returnFocus(cameFrom.current);
    }
    closeToast(id);
  }

  return (
    <div
      ref={box}
      className="toast"
      style={{ "--toast-wanted": `${width}px` } as React.CSSProperties}
      data-closing={closing || undefined}
      inert={closing}
      onPointerEnter={(event) => {
        // A tap has no "leave", so the time would never go on
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          cameFrom.current = event.relatedTarget;
        }
        setFocused(true);
      }}
      onBlur={(event) => {
        // Still in it when only the browser window lost the focus
        setFocused(event.currentTarget.contains(document.activeElement));
      }}
      onAnimationEnd={(event) => {
        if (event.animationName === "toast-close") removeToast(id);
      }}
    >
      <div className="toast-clip">
        <span aria-hidden="true" className="toast-glass" {...glass} />
        <div ref={row} className="toast-row">
          <span className={`toast-icon ${undone ? "" : "text-[#8ff0b5]"}`}>
            {undone ? (
              <UndoIcon size={20} strokeWidth={2.2} />
            ) : (
              <TickIcon size={20} strokeWidth={2.6} />
            )}
          </span>
          <span className="toast-text">{text}</span>
          {button && (
            <button
              type="button"
              onClick={button.onClick}
              className="toast-button"
            >
              {button.label}
            </button>
          )}
          <button
            type="button"
            onClick={closeByPerson}
            aria-label="Close"
            className="toast-close"
          >
            <CrossIcon size={14} />
          </button>
        </div>
        <span aria-hidden="true" className="toast-glint" />
      </div>
      <span aria-hidden="true" className="toast-rim" />
    </div>
  );
}

function subscribeToTab(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/** Back to where the focus was, or to the page if that is gone or hidden */
function returnFocus(target: Element | null) {
  if (target instanceof HTMLElement) target.focus({ preventScroll: true });
  if (!target || document.activeElement !== target) {
    document.getElementById("main-content")?.focus({ preventScroll: true });
  }
}
