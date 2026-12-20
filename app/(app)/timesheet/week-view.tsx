"use client";

import { useState, useTransition } from "react";
import {
  checkNewEntry,
  dateParts,
  isReminderDue,
  isWeekEditable,
  lastLoggableDay,
  reportedHours,
  slotTimes,
  submitReminderAt,
  weekDates,
  type CalendarMeeting,
  type NewEntryInput,
  type TimesheetWeek,
} from "@/lib/timesheet/week";
import type {
  JiraSuggestion,
  JiraSuggestionsResult,
} from "@/lib/connectors/jira-shared";
import { addTimeEntry, submitTimesheet } from "./actions";
import { AddTimePanel, ReadOnlyPanel } from "./add-time-panel";
import { ApprovalProgress, CorrectionsPanel } from "./approval-progress";
import { JiraSuggestions } from "./jira-suggestions";
import { WeekCalendar } from "./week-calendar";
import { WeekSummary } from "./week-summary";

/**
 * Everything inside one opened week: the hours box, the calendar and the
 * form (or the Read only card). Each week keeps its own half-filled form,
 * so closing and reopening a week doesn't lose what you typed. Saving goes
 * through the Server Actions; the page then reloads this week from the server.
 */
export function WeekView({
  week,
  today,
  now,
  hasApprover,
  projects,
  jira,
}: {
  week: TimesheetWeek;
  today: string;
  now: string;
  /** False when nobody approves this person's timesheets */
  hasApprover: boolean;
  /** Active projects the person can log time to */
  projects: { id: string; name: string }[];
  /** Jira issues for this week (only given for the current week) */
  jira?: JiraSuggestionsResult;
}) {
  const days = weekDates(week.weekStart);
  const editable = isWeekEditable(week.status);
  const reminder = submitReminderAt(week.weekStart);
  const reminderDate = dateParts(reminder.date);

  const [draft, setDraft] = useState<NewEntryInput>({
    date: lastLoggableDay(week.weekStart, today),
    start: "",
    end: "",
    title: "",
    note: "",
    source: "MANUAL",
    // With one project it's chosen already; otherwise the person picks
    projectId:
      projects.length === 1
        ? projects[0].id
        : projects.length === 0
          ? null
          : undefined,
    issueKey: undefined,
  });
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  // True while a Server Action is saving, so buttons can't be clicked twice
  const [saving, startSaving] = useTransition();

  function changeDraft(next: NewEntryInput) {
    setDraft(next);
    setError(null);
  }

  function pickSlot(date: string, hour: number) {
    // 12:00 and 13:00 are cut short so they don't run into the break
    const slot = slotTimes(hour);
    if (!slot) return;
    changeDraft({
      ...draft,
      date,
      start: slot.start,
      end: slot.end,
      source: "MANUAL",
      issueKey: undefined,
    });
  }

  function pickMeeting(meeting: CalendarMeeting) {
    changeDraft({
      ...draft,
      date: meeting.date,
      start: meeting.start,
      end: meeting.end,
      title: meeting.title,
      // The person has to say what they did in the meeting
      note: "",
      // Teams meetings are in the Outlook calendar too
      source: "OUTLOOK",
      issueKey: undefined,
    });
  }

  function useJiraIssue(issue: JiraSuggestion) {
    changeDraft({
      ...draft,
      title: `${issue.key} ${issue.summary}`.slice(0, 200),
      // The person has to say what they did on the issue
      note: "",
      source: "JIRA",
      issueKey: issue.key,
    });
  }

  function addEntry() {
    // The date picker can be typed into, so make sure the day is in this week
    if (!days.includes(draft.date)) {
      setError("Pick a day from Monday to Friday of this week.");
      return;
    }
    // Check in the browser first for a quick answer; the server checks again
    const problem = checkNewEntry(draft, today);
    if (problem) {
      setError(problem);
      return;
    }
    // The project decides who approves the time, so it is never guessed
    if (draft.projectId === undefined) {
      setError("Choose a project, or Internal work.");
      return;
    }

    startSaving(async () => {
      const result = await addTimeEntry(draft);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Added ${draft.start}–${draft.end} to your time report.`);
      setDraft({
        ...draft,
        start: "",
        end: "",
        title: "",
        note: "",
        source: "MANUAL",
        issueKey: undefined,
      });
    });
  }

  function submitWeek() {
    startSaving(async () => {
      const result = await submitTimesheet(week.weekStart);
      setMessage(
        result.ok
          ? `${hasApprover ? "Submitted for approval" : "Submitted"}. This week is now read only.`
          : result.error,
      );
    });
  }

  return (
    <div className="flex flex-col gap-[18px] pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="text-sub m-0 min-h-5 flex-1 text-sm">
          {message}
        </p>
        {editable && !isReminderDue(week, today, now) && (
          <span className="text-sub text-xs">
            Reminder on {reminderDate.weekday} {reminderDate.day}{" "}
            {reminderDate.month} at {reminder.time} if not submitted
          </span>
        )}
        {editable && (
          <button
            type="button"
            onClick={submitWeek}
            disabled={saving}
            className="focus-ring bg-brand-strong h-11 rounded-full px-5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving
              ? "Saving…"
              : hasApprover
                ? "Submit for approval"
                : "Submit timesheet"}
          </button>
        )}
      </div>

      {/* A week sent back by the approver: show why, so it can be fixed */}
      {week.status === "REJECTED" && week.decisionNote && (
        <p className="glass border-brand text-body m-0 rounded-[16px] border-l-4 px-5 py-3 text-sm">
          <b className="text-ink font-semibold">Sent back:</b>{" "}
          {week.decisionNote}
        </p>
      )}

      <WeekSummary
        total={reportedHours(week.entries)}
        statusLabel={week.statusLabel}
      />

      {week.approval && <ApprovalProgress approval={week.approval} />}

      <div className="desktop:grid-cols-[minmax(0,1fr)_300px] grid gap-[22px]">
        <WeekCalendar
          days={days}
          today={today}
          now={now}
          entries={week.entries}
          meetings={week.meetings}
          draft={draft}
          readOnly={!editable}
          onPickSlot={pickSlot}
          onPickMeeting={pickMeeting}
        />
        {editable ? (
          <div className="flex flex-col gap-[22px]">
            <AddTimePanel
              days={days}
              today={today}
              entries={week.entries}
              projects={projects}
              draft={draft}
              error={error}
              saving={saving}
              onChange={changeDraft}
              onAdd={addEntry}
            />
            {jira && <JiraSuggestions result={jira} onUse={useJiraIssue} />}
          </div>
        ) : week.approval?.canResubmit ? (
          <CorrectionsPanel
            approval={week.approval}
            entries={week.entries}
            projects={projects}
            days={days}
            today={today}
          />
        ) : (
          <ReadOnlyPanel
            statusLabel={week.statusLabel}
            submittedNote={week.submittedNote}
            decisionNote={week.decisionNote}
          />
        )}
      </div>
    </div>
  );
}
