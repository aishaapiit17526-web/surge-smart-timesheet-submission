import { useId, type ReactNode } from "react";
import {
  formatHours,
  hoursOnDate,
  isWeekEditable,
  totalHours,
  weekDates,
  weekRangeLabel,
  type TimesheetProject,
  type TimesheetWeek,
} from "@/lib/timesheet/week";

/**
 * Past weeks, newest first. Each one is a dropdown: click the row to open
 * that week's calendar underneath it. Submitted weeks open read only, weeks
 * that weren't submitted can be edited.
 */
export function PreviousWeeks({
  weeks,
  projects,
  openWeeks,
  onToggle,
  renderWeek,
}: {
  weeks: TimesheetWeek[];
  projects: TimesheetProject[];
  /** weekStart of every week that is open */
  openWeeks: string[];
  onToggle: (weekStart: string) => void;
  /** What to show inside an opened week */
  renderWeek: (week: TimesheetWeek) => ReactNode;
}) {
  return (
    <section
      aria-labelledby="previous-weeks-heading"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="previous-weeks-heading"
          className="font-heading text-ink m-0 text-lg font-semibold"
        >
          Previous timesheets
        </h2>
        <span className="text-sub text-xs">
          Click a week to open its calendar
        </span>
      </div>

      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {weeks.map((week) => (
          <li key={week.weekStart}>
            <WeekDropdown
              week={week}
              projects={projects}
              open={openWeeks.includes(week.weekStart)}
              onToggle={() => onToggle(week.weekStart)}
            >
              {renderWeek(week)}
            </WeekDropdown>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One week as a dropdown: a summary row you click, and the week's content
 * under it. Closed content is only hidden, not removed, so a half-filled
 * form is still there when you open the week again.
 */
export function WeekDropdown({
  week,
  projects,
  open,
  onToggle,
  children,
}: {
  week: TimesheetWeek;
  projects: TimesheetProject[];
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const contentId = useId();
  const editable = isWeekEditable(week.status);
  // Hours per weekday, for the small bars
  const dayTotals = weekDates(week.weekStart).map((date) =>
    hoursOnDate(week.entries, date),
  );
  // "EduTrack · FitPulse": the first word of each project worked on
  const projectNames = projects
    .filter((project) =>
      week.entries.some((entry) => entry.projectId === project.id),
    )
    .map((project) => project.name.split(" ")[0])
    .join(" · ");

  return (
    <div id={`week-${week.weekStart}`} className="scroll-mt-6">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={contentId}
        className={`glass lift focus-ring flex w-full flex-wrap items-center gap-x-5 gap-y-2 rounded-[16px] px-5 py-3.5 text-left ${
          open ? "outline-ink outline-2" : ""
        }`}
      >
        <span className="flex w-[170px] flex-col">
          <span className="text-ink text-[15px] font-semibold">
            {weekRangeLabel(week.weekStart)}
          </span>
          <span className="text-sub text-xs">{week.submittedNote}</span>
        </span>

        <span aria-hidden="true" className="flex h-[22px] items-end gap-1">
          {dayTotals.map((hours, day) => (
            <span
              key={day}
              className="bg-ink/75 w-2 rounded-[2px]"
              style={{ height: `${Math.max(3, (hours / 8) * 22)}px` }}
            />
          ))}
        </span>

        <span className="text-sub min-w-0 flex-1 text-[13px]">
          {projectNames}
        </span>

        <span className="font-heading text-ink w-16 text-right text-lg font-semibold">
          {formatHours(totalHours(week.entries))}
        </span>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${
            editable ? "bg-brand/10 text-brand-strong" : "bg-chip text-sub"
          }`}
        >
          <span
            aria-hidden="true"
            className={`size-2 ${editable ? "bg-brand" : "bg-ink"}`}
          />
          {week.statusLabel}
        </span>

        <span className="text-sub w-[64px] text-right text-xs">
          {editable ? "Can edit" : "Read only"}
        </span>

        {/* Arrow that points down when closed and up when open */}
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`text-ink flex-none transition-transform ${
            open ? "rotate-180" : ""
          }`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      <div id={contentId} hidden={!open}>
        {children}
      </div>
    </div>
  );
}
