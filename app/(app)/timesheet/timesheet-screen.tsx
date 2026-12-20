"use client";

import { useState } from "react";
import type { JiraSuggestionsResult } from "@/lib/connectors/jira-shared";
import {
  isReminderDue,
  weekRangeLabel,
  type TimesheetWeek,
} from "@/lib/timesheet/week";
import { PreviousWeeks, WeekDropdown } from "./previous-weeks";
import { SubmitReminder } from "./submit-reminder";
import { WeekView } from "./week-view";

interface TimesheetScreenProps {
  currentWeekStart: string;
  today: string;
  now: string;
  /** This week and older weeks, newest first, loaded from the database */
  weeks: TimesheetWeek[];
  /** False when nobody approves this person's timesheets */
  hasApprover: boolean;
  /** Active projects the person can log time to */
  projects: { id: string; name: string }[];
  /** A week to open as well, e.g. from a notification (?week=) */
  openWeek?: string | null;
  /** Jira issues for this week, shown under the form */
  jira: JiraSuggestionsResult;
}

/**
 * My timesheet. Every week is a dropdown: this week starts open, past weeks
 * start closed. Any of them can be opened or closed, so you can hide this
 * week while you fix an older one. Adding time and submitting are saved by
 * the Server Actions in actions.ts, which then reload `weeks` from the server.
 */
export function TimesheetScreen({
  currentWeekStart,
  today,
  now,
  weeks,
  hasApprover,
  projects,
  openWeek,
  jira,
}: TimesheetScreenProps) {
  // weekStart of every open week
  const [openWeeks, setOpenWeeks] = useState<string[]>(
    openWeek && openWeek !== currentWeekStart
      ? [currentWeekStart, openWeek]
      : [currentWeekStart],
  );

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

  function renderWeek(week: TimesheetWeek) {
    return (
      <WeekView
        week={week}
        today={today}
        now={now}
        hasApprover={hasApprover}
        projects={projects}
        // Jira is only asked about this week
        jira={week.weekStart === currentWeekStart ? jira : undefined}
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
          open={openWeeks.includes(currentWeek.weekStart)}
          onToggle={() => toggleWeek(currentWeek.weekStart)}
        >
          {renderWeek(currentWeek)}
        </WeekDropdown>
      </section>

      <PreviousWeeks
        weeks={pastWeeks}
        openWeeks={openWeeks}
        onToggle={toggleWeek}
        renderWeek={renderWeek}
      />
    </>
  );
}
