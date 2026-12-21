"use client";

import { useId, useRef } from "react";
import { useGlassLens } from "@/components/ui/glass-lens";
import { Modal } from "@/components/ui/modal";

const LENS = { width: 360, height: 154, radius: 16, rim: 15 };

/**
 * Asked before a week is submitted. Cancel, Escape and a click outside all
 * call `onClose` and change nothing. The look is .submit-question in
 * globals.css.
 */
export function SubmitQuestion({
  open,
  note,
  onClose,
  onConfirm,
}: {
  open: boolean;
  /** Something to know first, or null */
  note: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const lens = useGlassLens(LENS);

  return (
    <>
      {lens.filters}
      <Modal
        open={open}
        onClose={onClose}
        labelledBy={titleId}
        alert
        initialFocus={cancel}
        bare
        className="submit-question"
      >
        <span
          aria-hidden="true"
          className="submit-question-glass"
          {...lens.glass}
        />
        <span aria-hidden="true" className="submit-question-rim" />
        <h2 id={titleId} className="submit-question-title font-heading">
          Are you sure you want to submit this timesheet?
        </h2>
        {note && <p className="submit-question-note">{note}</p>}
        <div className="submit-question-answers">
          <button ref={cancel} type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm}>
            Yes
          </button>
        </div>
      </Modal>
    </>
  );
}
