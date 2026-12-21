"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { BlockedIcon } from "@/components/layout/icons";
import { BUTTON_STYLES } from "@/components/ui/button";
import { showToast } from "@/components/ui/toast";
import type { ActiveFormState } from "../actions";

const TEXT = "m-0 text-[13px] leading-[1.45]";

/**
 * Deactivate (after a confirmation step) or reactivate an employee. Nobody
 * is ever deleted: a deactivated person keeps their history and can be
 * reactivated at any time.
 */
export function DeactivatePanel({
  name,
  isActive,
  isSelf,
  action,
}: {
  name: string;
  isActive: boolean;
  /** HR can't deactivate themselves */
  isSelf: boolean;
  /** setEmployeeActiveAction, bound on the server to this employee */
  action: (state: ActiveFormState) => Promise<ActiveFormState>;
}) {
  const [state, formAction, pending] = useActionState(
    async (previous: ActiveFormState) => {
      const result = await action(previous);
      if (!result.error) {
        showToast({
          text: isActive ? `${name} deactivated` : `${name} reactivated`,
        });
      }
      return result;
    },
    { error: null },
  );
  const [confirming, setConfirming] = useState(false);
  const [shownActive, setShownActive] = useState(isActive);
  const questionRef = useRef<HTMLParagraphElement>(null);
  const mainButtonRef = useRef<HTMLButtonElement>(null);
  const [focusTarget, setFocusTarget] = useState<"question" | "button" | null>(
    null,
  );

  // The page refreshed after a (de)activation: close the question, and
  // put focus on the panel's new button
  if (shownActive !== isActive) {
    setShownActive(isActive);
    setConfirming(false);
    setFocusTarget("button");
  }

  // Runs when the question opens or closes, or the employee is (de)activated
  useEffect(() => {
    if (focusTarget === "question") questionRef.current?.focus();
    if (focusTarget === "button") mainButtonRef.current?.focus();
  }, [focusTarget, confirming, isActive]);

  function openQuestion() {
    setFocusTarget("question");
    setConfirming(true);
  }

  function closeQuestion() {
    setFocusTarget("button");
    setConfirming(false);
  }

  return (
    <section
      aria-labelledby="access-heading"
      className="glass flex flex-col gap-3 rounded-[22px] px-[22px] py-5"
    >
      <h2
        id="access-heading"
        className="font-heading text-ink m-0 text-[17px] font-semibold"
      >
        {isActive ? "Deactivate" : "Reactivate"}
      </h2>

      {!isActive ? (
        <>
          <p className={`${TEXT} text-body`}>
            {name} can&apos;t sign in while deactivated.
          </p>
          <form action={formAction} className="flex">
            <button
              ref={mainButtonRef}
              type="submit"
              disabled={pending}
              className={BUTTON_STYLES.secondary}
            >
              Reactivate employee
            </button>
          </form>
        </>
      ) : isSelf ? (
        <p className={`${TEXT} text-sub`}>
          You can&apos;t deactivate your own account.
        </p>
      ) : confirming ? (
        <>
          <p
            ref={questionRef}
            tabIndex={-1}
            className={`${TEXT} text-body outline-none`}
          >
            <span className="text-ink font-medium">Deactivate {name}?</span>{" "}
            They will be signed out and won&apos;t be able to sign in. Their
            history is kept, and you can reactivate them at any time.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <form action={formAction} className="flex">
              <button
                type="submit"
                disabled={pending}
                className={BUTTON_STYLES.danger}
              >
                <BlockedIcon />
                Yes, deactivate
              </button>
            </form>
            <button
              type="button"
              disabled={pending}
              onClick={closeQuestion}
              className={BUTTON_STYLES.secondary}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button
          ref={mainButtonRef}
          type="button"
          onClick={openQuestion}
          className={`${BUTTON_STYLES.danger} self-start`}
        >
          <BlockedIcon />
          Deactivate employee
        </button>
      )}

      {state.error && (
        <p
          role="alert"
          className="text-danger m-0 text-xs leading-[1.45] font-medium"
        >
          {state.error}
        </p>
      )}
    </section>
  );
}
