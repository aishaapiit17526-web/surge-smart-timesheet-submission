"use client";

import { useState } from "react";
import {
  isReminderDue,
  weekRangeLabel,
  type TimesheetProject,
  type TimesheetWeek,
} from "@/lib/timesheet/week";
import { PreviousWeeks, WeekDropdown } from "./previous-weeks";
import { SubmitReminder } from "./submit-reminder";
import { WeekView } from "./week-view";

interface TimesheetScreenProps {
  currentWeekStart: string;
  today: string;
  now: string;
  projects: TimesheetProject[];
  /** This week and older weeks, newest first */
  initialWeeks: TimesheetWeek[];
}

/**
 * My timesheet. Every week is a dropdown: this week starts open, past weeks
 * start closed. Any of them can be opened or closed, so you can hide this
 * week while you fix an older one. For now everything stays in the browser
 * (sample data).
 */
export function TimesheetScreen({
  currentWeekStart,
  today,
  now,
  projects,
  initialWeeks,
}: TimesheetScreenProps) {
  const [weeks, setWeeks] = useState(initialWeeks);
  // weekStart of every open week
  const [openWeeks, setOpenWeeks] = useState<string[]>([currentWeekStart]);

  const currentWeek =
    weeks.find((week) => week.weekStart === currentWeekStart) ?? weeks[0];
  const pastWeeks = weeks.filter(
    (week) => week.weekStart !== currentWeek.weekStart,
  );

  // Weeks whose Friday 18:00 reminder has passed and that still aren't submitted
  const dueWeeks = weeks.filter((week) => isReminderDue(week, today, now));

  /** From the reminder: open the week (if it's closed) and scroll to it */
  function openFromReminder(weekStart: string) {
    if (!openWeeks.includes(weekStart)) {
      setOpenWeeks([...openWeeks, weekStart]);
    }
    document
      .getElementById(`week-${weekStart}`)
      ?.scrollIntoView({ behavior: "smooth" });
  }

  function toggleWeek(weekStart: string) {
    setOpenWeeks((open) =>
      open.includes(weekStart)
        ? open.filter((start) => start !== weekStart)
        : [...open, weekStart],
    );
  }

  /** Changes one week and leaves the others alone */
  function updateWeek(
    weekStart: string,
    change: (week: TimesheetWeek) => TimesheetWeek,
  ) {
    setWeeks((all) =>
      all.map((week) => (week.weekStart === weekStart ? change(week) : week)),
    );
  }

  function renderWeek(week: TimesheetWeek) {
    return (
      <WeekView
        week={week}
        today={today}
        now={now}
        projects={projects}
        onUpdate={(change) => updateWeek(week.weekStart, change)}
      />
    );
  }

  return (
    <>
      <header>
        <p className="text-sub m-0 text-xs">Weekly timesheet</p>
        <h1 className="font-heading text-ink desktop:text-[38px] m-0 mt-2 text-[30px] leading-[1.15] font-semibold">
          My timesheet,{" "}
          <span className="font-light">
            {weekRangeLabel(currentWeek.weekStart)}.
          </span>
        </h1>
      </header>

      <SubmitReminder weeks={dueWeeks} onOpen={openFromReminder} />

      <section
        aria-labelledby="this-week-heading"
        className="flex flex-col gap-3"
      >
        <h2
          id="this-week-heading"
          className="font-heading text-ink m-0 text-lg font-semibold"
        >
          This week
        </h2>
        <WeekDropdown
          week={currentWeek}
          projects={projects}
          open={openWeeks.includes(currentWeek.weekStart)}
          onToggle={() => toggleWeek(currentWeek.weekStart)}
        >
          {renderWeek(currentWeek)}
        </WeekDropdown>
      </section>

      <PreviousWeeks
        weeks={pastWeeks}
        projects={projects}
        openWeeks={openWeeks}
        onToggle={toggleWeek}
        renderWeek={renderWeek}
      />
    </>
  );
}
