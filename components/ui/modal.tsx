"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

const PLACE =
  "m-auto max-h-[calc(100dvh-32px)] max-w-[calc(100%-32px)] border-0 p-0";
const CARD =
  "bg-dialog-bg text-body shadow-dialog backdrop:bg-backdrop overflow-hidden rounded-[24px] backdrop-blur-[40px]";
const BARE = "overflow-visible bg-transparent";

/**
 * A pop-up dialog over a dimmed page (docs/design/f3-f4-project-teams).
 *
 * Built on the browser's own modal <dialog>: while it is open, the rest of
 * the page can't be clicked or reached with Tab, and Escape closes it.
 * Clicking the dimmed page closes it too. The content is only rendered
 * while open, so it starts fresh every time.
 *
 * The parent decides where focus goes after closing, in `onClose` (the
 * browser already returns it to the button that opened the dialog, if that
 * button is still on the page).
 */
export function Modal({
  open,
  onClose,
  labelledBy,
  describedBy,
  alert = false,
  initialFocus,
  bare = false,
  className = "",
  children,
}: {
  open: boolean;
  /** Called when the dialog closes, by Escape, a click outside, or `open` */
  onClose: () => void;
  /** id of the dialog's title */
  labelledBy: string;
  /** id of the text that explains it */
  describedBy?: string;
  /** A question that needs an answer (e.g. "Remove ...?") */
  alert?: boolean;
  /** Focused when the dialog opens. Defaults to the first button or field. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Leaves out the card's colours, corners and dimmed page: `className` has its own */
  bare?: boolean;
  /** Width, e.g. "w-[520px]" */
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      initialFocus?.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialFocus]);

  return (
    <dialog
      ref={ref}
      role={alert ? "alertdialog" : undefined}
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onClose={onClose}
      // A click on the dimmed page lands on the <dialog> itself
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className={`${PLACE} ${bare ? BARE : CARD} ${className}`}
    >
      {open && children}
    </dialog>
  );
}
