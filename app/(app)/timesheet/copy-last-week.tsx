"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { CopyIcon } from "@/components/layout/icons";
import {
  copySummary,
  planCopy,
  type CopyPlan,
} from "@/lib/timesheet/copy-week";
import type { GridWeek, TaskOption } from "@/lib/timesheet/grid";
import { weekRangeLabel } from "@/lib/timesheet/week";
import "./copy-last-week.css";

/** What is ticked in the bar. Nothing is, when it opens. */
interface Ticks {
  tasks: boolean;
  /** Tasks unticked in the list */
  skipped: string[];
  hours: boolean;
}
const NOTHING: Ticks = { tasks: false, skipped: [], hours: false };

/**
 * "Copy last week": whether the bar is open, what is ticked in it, and what
 * that would copy. `plan` is null when there is nothing to copy from, or the
 * week can't be changed: then there is no button.
 */
export function useCopyLastWeek(
  week: GridWeek,
  weeks: GridWeek[],
  taskOptions: TaskOption[],
  today: string,
) {
  const [ticks, setTicks] = useState<Ticks | null>(null);
  const { tasks, skipped, hours } = ticks ?? NOTHING;

  const planFor = (taskIds: string[]) =>
    week.mode === "edit"
      ? planCopy(week, weeks, taskOptions, today, { taskIds, hours: true })
      : null;
  const taskIds = tasks
    ? (planFor([])?.missingTasks ?? [])
        .map((task) => task.taskId)
        .filter((id) => !skipped.includes(id))
    : [];
  const withHours = planFor(taskIds);
  const hoursAvailable = (withHours?.cells.length ?? 0) > 0;
  const copyHours = hours && hoursAvailable;
  const plan: CopyPlan | null =
    withHours && !copyHours
      ? { ...withHours, cells: [], totalHours: 0 }
      : withHours;

  return {
    open: ticks !== null && plan !== null,
    ticks: ticks ?? NOTHING,
    plan,
    /** What to send to the server; it works out the same plan again */
    input: {
      weekStart: week.weekStart,
      taskIds,
      hours: copyHours,
      cells: plan?.cells.length ?? 0,
      totalHours: plan?.totalHours ?? 0,
    },
    hoursAvailable,
    setTicks,
    show: () => setTicks(NOTHING),
    hide: () => setTicks(null),
  };
}
export type CopyLastWeek = ReturnType<typeof useCopyLastWeek>;

export function CopyLastWeekButton({
  button,
  open,
  barId,
  onClick,
}: {
  button: RefObject<HTMLButtonElement | null>;
  open: boolean;
  barId: string;
  onClick: () => void;
}) {
  return (
    <button
      ref={button}
      type="button"
      aria-expanded={open}
      aria-controls={barId}
      onClick={onClick}
      className="focus-ring text-ink dark:bg-surface dark:border-field-border inline-flex min-h-11 items-center gap-2 rounded-full border border-[#bdbbc0] bg-white px-4 text-sm font-semibold whitespace-nowrap"
    >
      <CopyIcon size={16} />
      Copy last week
    </button>
  );
}

/**
 * The bar between the "Hours by activity" heading and the table. It stays on the
 * page while it is closed, with no height, so it can open and close smoothly.
 */
export function CopyBar({
  id,
  copy,
  plan,
  copying,
  onCopy,
  onClose,
}: {
  id: string;
  copy: CopyLastWeek;
  plan: CopyPlan;
  copying: boolean;
  onCopy: () => void;
  /** Cancel or Escape */
  onClose: () => void;
}) {
  const { open, ticks, setTicks, hoursAvailable } = copy;
  const titleId = useId();
  const bar = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const missing = plan.missingTasks;
  const showTasks = ticks.tasks && missing.length > 0;
  const summary = copySummary(plan);

  useEffect(() => {
    if (!open) return;
    const first = bar.current?.querySelector<HTMLElement>("input:enabled");
    (first ?? cancel.current)?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open || copying) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      // An open form or list closes first, and the calendar while it has focus
      if (document.querySelector(".popover-surface")) return;
      if (document.activeElement?.closest(".ts-cal")) return;
      onClose();
    }
    // Before the others hear the key, so a form is still open at that point
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, copying, onClose]);

  return (
    <div ref={bar} id={id} className="copy-grow" data-open={open} inert={!open}>
      <div>
        <div role="group" aria-labelledby={titleId} className="copy-bar">
          <div className="copy-bar-row">
            <p id={titleId} className="copy-bar-title font-heading">
              Copy from {weekRangeLabel(plan.sourceWeekStart)}
            </p>
            <label className="copy-bar-choice">
              <input
                type="checkbox"
                checked={showTasks}
                disabled={missing.length === 0 || copying}
                onChange={(event) =>
                  setTicks({
                    ...ticks,
                    tasks: event.target.checked,
                    skipped: [],
                  })
                }
              />
              Tasks
              <small>
                {missing.length === 0
                  ? "Already here"
                  : `${missing.length} not here yet`}
              </small>
            </label>
            <label className="copy-bar-choice">
              <input
                type="checkbox"
                checked={ticks.hours && hoursAvailable}
                disabled={!hoursAvailable || copying}
                onChange={(event) =>
                  setTicks({ ...ticks, hours: event.target.checked })
                }
              />
              Hours
            </label>
            <div className="copy-bar-actions">
              <button
                ref={cancel}
                type="button"
                disabled={copying}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!summary}
                // Not `disabled` while copying: that would lose the focus
                aria-disabled={copying || undefined}
                aria-busy={copying || undefined}
                onClick={onCopy}
              >
                {copying ? "Copying…" : summary ? `Copy ${summary}` : "Copy"}
              </button>
            </div>
          </div>

          <div
            className="copy-grow copy-grow-tasks"
            data-open={showTasks}
            inert={!showTasks}
          >
            <div>
              <ul aria-label="Tasks to add" className="copy-bar-tasks">
                {missing.map((task) => (
                  <li key={task.taskId}>
                    <label className="copy-bar-choice">
                      <input
                        type="checkbox"
                        checked={!ticks.skipped.includes(task.taskId)}
                        disabled={copying}
                        onChange={(event) =>
                          setTicks({
                            ...ticks,
                            skipped: event.target.checked
                              ? ticks.skipped.filter(
                                  (item) => item !== task.taskId,
                                )
                              : [...ticks.skipped, task.taskId],
                          })
                        }
                      />
                      {task.key ? `${task.key} ${task.title}` : task.title}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {/* Tells screen readers what the preview in the table shows */}
          <p role="status" className="sr-only">
            {ticks === NOTHING
              ? ""
              : summary
                ? `${summary} will be copied.`
                : "Nothing will be copied."}
          </p>
        </div>
      </div>
    </div>
  );
}
