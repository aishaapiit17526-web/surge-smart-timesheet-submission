"use client";

import { useState, useTransition } from "react";
import { CalendarIcon } from "@/components/layout/icons";
import {
  addedSummary,
  formatMinutes,
  openQuestions,
  reviewText,
  type CalendarWeekView,
} from "@/lib/timesheet/calendar-autofill";
import { MAX_DAY_HOURS, formatDuration } from "@/lib/timesheet/grid";
import { shortDate } from "@/lib/timesheet/week";
import { resolveOverlap, type ActionResult } from "./actions";
import { ReviewButtons } from "./activity-list";

const SMALL =
  "focus-ring border-field-border bg-field-bg text-ink min-h-9 rounded-full border px-3 text-left text-xs disabled:opacity-50";

/**
 * One line about the hours the calendar filled in, e.g. "6 calendar
 * activities added • 4 h 30 min", and below it only what needs an answer:
 * calendar changes under the person's own hours, activities at the same time
 * on different rows, and time that doesn't fit.
 */
export function CalendarSummary({
  weekStart,
  view,
  canChange,
  reviewOpen,
  onReview,
}: {
  weekStart: string;
  view: CalendarWeekView;
  /** The week is a draft, or was sent back as a whole */
  canChange: boolean;
  /** The calendar is already open beside the timesheet */
  reviewOpen: boolean;
  onReview: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const questions = canChange ? openQuestions(view) : 0;
  const weekend = canChange ? view.weekend : [];
  if (view.added.activities === 0 && view.adjusted === 0 && questions + weekend.length === 0) {
    return null;
  }

  function run(change: () => Promise<ActionResult>) {
    setError(null);
    startSaving(async () => {
      const result = await change();
      if (!result.ok) setError(result.error);
    });
  }

  return (
    <section
      aria-label="Time from your calendar"
      className="border-ink/8 bg-surface/55 rounded-[14px] border px-4 py-2.5"
    >
      <div className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1">
        <span aria-hidden="true" className="text-sub flex">
          <CalendarIcon size={16} />
        </span>
        <p className="text-ink m-0 min-w-0 flex-1 text-[13px]">
          {addedSummary(view.added)}
          {view.adjusted > 0 && (
            <span className="text-sub">
              {" "}
              · {view.adjusted} {view.adjusted === 1 ? "day" : "days"} changed by you
            </span>
          )}
        </p>
        {!reviewOpen && (
          <button
            type="button"
            onClick={onReview}
            className="focus-ring text-ink min-h-9 rounded-full px-2 text-[12.5px] font-semibold underline underline-offset-2"
          >
            Review activities
          </button>
        )}
      </div>

      {questions + weekend.length > 0 && (
        <ul className="m-0 mt-1 flex list-none flex-col p-0">
          {view.reviews.map((review) => (
            <li key={review.cellKey} className="border-row-line text-ink border-t py-2.5 text-[12.5px]">
              {reviewText(review)}
              <ReviewButtons weekStart={weekStart} review={review} disabled={saving} run={run} />
            </li>
          ))}
          {view.overlaps.map((overlap) => (
            <li
              key={`${overlap.date}|${overlap.timeLabel}`}
              className="border-row-line text-ink border-t py-2.5 text-[12.5px]"
            >
              {shortDate(overlap.date)}, {overlap.timeLabel}: {overlap.options.length} activities
              at the same time. Where should {formatMinutes(overlap.minutes)} go?
              <div className="mt-2 flex flex-wrap gap-1.5">
                {overlap.options.map((option) => (
                  <button
                    key={option.commitmentId}
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      run(() =>
                        resolveOverlap({
                          weekStart,
                          date: overlap.date,
                          commitmentId: option.commitmentId,
                          overIds: overlap.options
                            .map((other) => other.commitmentId)
                            .filter((id) => id !== option.commitmentId),
                        }),
                      )
                    }
                    className={SMALL}
                  >
                    <b className="font-semibold">{option.title}</b> · {option.targetLabel}
                  </button>
                ))}
              </div>
            </li>
          ))}
          {view.held.map((held) => (
            <li
              key={`${held.date}|${held.rowLabel}`}
              className="border-row-line text-ink border-t py-2.5 text-[12.5px]"
            >
              {held.rowLabel}, {shortDate(held.date)}: {formatDuration(held.hours)} wasn&apos;t added,
              because a day can have at most {MAX_DAY_HOURS} hours. Lower other hours on that day to
              make room.
            </li>
          ))}
          {weekend.map((item) => (
            <li
              key={`${item.date}|${item.title}`}
              className="border-row-line text-ink border-t py-2.5 text-[12.5px]"
            >
              {item.title}, {shortDate(item.date)}: {formatMinutes(item.minutes)} wasn&apos;t added.
              The timesheet only has Monday to Friday.
            </li>
          ))}
        </ul>
      )}
      <p role="alert" className="text-danger m-0 mt-1 text-[12.5px] empty:hidden">
        {error}
      </p>
    </section>
  );
}
