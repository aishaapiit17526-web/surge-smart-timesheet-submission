"use client";

import { useLayoutEffect, useState, type RefObject } from "react";
import { CrossIcon, TickIcon, UndoIcon } from "@/components/layout/icons";
import { useGlassLens } from "./glass-lens";

const LENS = { width: 344, height: 52, radius: 26, rim: 17 };

/** What just happened to a week, shown in the pop-up */
export interface WeekToastContent {
  kind: "submitted" | "recalled" | "copied";
  weekStart: string;
}

const TEXT: Record<WeekToastContent["kind"], string> = {
  submitted: "Submitted for approval",
  recalled: "Recalled. You can edit it again.",
  copied: "Copied from last week",
};

/**
 * The pop-up at the bottom right straight after a week is submitted,
 * recalled or copied to. It has no timer: it stays until the parent sets
 * `toast` to null, then closes with a short animation. The look is
 * .week-toast in globals.css.
 */
export function WeekToast({
  toast,
  canRecall,
  onRecall,
  onClose,
  closeButton,
}: {
  toast: WeekToastContent | null;
  /** Shows Recall next to "Submitted for approval" */
  canRecall: boolean;
  onRecall: () => void;
  onClose: () => void;
  closeButton: RefObject<HTMLButtonElement | null>;
}) {
  // What the pop-up shows. It stays as it was while the pop-up closes.
  const [shown, setShown] = useState<
    (WeekToastContent & { canRecall: boolean }) | null
  >(null);
  if (
    toast &&
    (shown?.kind !== toast.kind ||
      shown.weekStart !== toast.weekStart ||
      shown.canRecall !== canRecall)
  ) {
    setShown({ ...toast, canRecall });
  }
  const closing = toast === null;
  const lens = useGlassLens(LENS);

  // Leaving the page hides it but keeps its state, so clear it: the pop-up
  // shouldn't be there when the person comes back
  useLayoutEffect(() => () => setShown(null), []);

  return (
    <>
      {lens.filters}
      {/* Always on the page, so screen readers announce what appears in it */}
      <div role="status" className="week-toast-area">
        {shown && (
          <div
            key={`${shown.kind} ${shown.weekStart}`}
            className="week-toast"
            data-closing={closing || undefined}
            inert={closing}
            onAnimationEnd={(event) => {
              if (event.animationName === "toast-close") setShown(null);
            }}
          >
            <div className="week-toast-clip">
              <span
                aria-hidden="true"
                className="week-toast-glass"
                {...lens.glass}
              />
              <div className="week-toast-row">
                <span
                  className={`week-toast-icon ${shown.kind === "recalled" ? "" : "text-[#8ff0b5]"}`}
                >
                  {shown.kind === "recalled" ? (
                    <UndoIcon size={20} strokeWidth={2.2} />
                  ) : (
                    <TickIcon size={20} strokeWidth={2.6} />
                  )}
                </span>
                <span className="week-toast-text">
                  {TEXT[shown.kind]}
                </span>
                {shown.kind === "submitted" && shown.canRecall && (
                  <button
                    type="button"
                    onClick={onRecall}
                    className="week-toast-recall"
                  >
                    Recall
                  </button>
                )}
                <button
                  ref={closeButton}
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="week-toast-close"
                >
                  <CrossIcon size={14} />
                </button>
              </div>
              <span aria-hidden="true" className="week-toast-glint" />
            </div>
            <span aria-hidden="true" className="week-toast-rim" />
          </div>
        )}
      </div>
    </>
  );
}
