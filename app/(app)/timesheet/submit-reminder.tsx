import { weekRangeLabel, type TimesheetWeek } from "@/lib/timesheet/week";

/**
 * The reminder to submit, shown at the top of My timesheet for every week
 * whose reminder time (Friday 18:00) has passed without it being submitted.
 * Nothing is shown when every week is submitted.
 */
export function SubmitReminder({
  weeks,
  onOpen,
}: {
  /** Only the weeks that are due a reminder */
  weeks: TimesheetWeek[];
  onOpen: (weekStart: string) => void;
}) {
  if (weeks.length === 0) return null;

  return (
    <section
      aria-label="Reminders"
      className="glass border-brand flex flex-col gap-2 rounded-[18px] border-l-4 px-5 py-4"
    >
      {weeks.map((week) => (
        <div key={week.weekStart} className="flex flex-wrap items-center gap-3">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="text-brand-strong flex-none"
          >
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
          <p className="text-ink m-0 min-w-0 flex-1 text-sm">
            <span className="font-semibold">
              Your timesheet for {weekRangeLabel(week.weekStart)} isn&apos;t
              submitted.
            </span>{" "}
            <span className="text-body">Please submit it for approval.</span>
          </p>
          <button
            type="button"
            onClick={() => onOpen(week.weekStart)}
            className="focus-ring bg-ink text-background h-9 rounded-full px-4 text-sm font-semibold"
          >
            Open week
          </button>
        </div>
      ))}
    </section>
  );
}
