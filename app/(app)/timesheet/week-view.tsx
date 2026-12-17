"use client";

import { useState } from "react";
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
import { AddTimePanel, ReadOnlyPanel } from "./add-time-panel";
import { WeekCalendar } from "./week-calendar";
import { WeekSummary } from "./week-summary";

/**
 * Everything inside one opened week: the hours box, the calendar and the
 * form (or the Read only card). Each week keeps its own half-filled form,
 * so closing and reopening a week doesn't lose what you typed.
 */
export function WeekView({
  week,
  today,
  now,
  onUpdate,
}: {
  week: TimesheetWeek;
  today: string;
  now: string;
  /** Changes this week in the list of weeks */
  onUpdate: (change: (week: TimesheetWeek) => TimesheetWeek) => void;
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
  });
  // The meeting the form was filled from, removed once it's added
  const [fromMeetingId, setFromMeetingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");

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
    });
    setFromMeetingId(null);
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
    });
    setFromMeetingId(meeting.id);
  }

  function addEntry() {
    const problem = checkNewEntry(draft, today);
    if (problem) {
      setError(problem);
      return;
    }

    onUpdate((w) => ({
      ...w,
      entries: [...w.entries, { id: crypto.randomUUID(), ...draft }],
      meetings: w.meetings.filter((meeting) => meeting.id !== fromMeetingId),
    }));
    setMessage(`Added ${draft.start}–${draft.end} to your time report.`);
    setDraft({
      ...draft,
      start: "",
      end: "",
      title: "",
      note: "",
      source: "MANUAL",
    });
    setFromMeetingId(null);
  }

  function submitWeek() {
    const { weekday, day, month } = dateParts(today);
    onUpdate((w) => ({
      ...w,
      status: "SUBMITTED",
      statusLabel: "Submitted · waiting for approval",
      submittedNote: `Submitted ${weekday} ${day} ${month}`,
    }));
    setMessage(
      "Submitted for approval. This week is now read only. (Sample only, not saved yet.)",
    );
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
            className="focus-ring bg-brand-strong h-11 rounded-full px-5 text-sm font-semibold text-white"
          >
            Submit for approval
          </button>
        )}
      </div>

      <WeekSummary
        total={reportedHours(week.entries)}
        statusLabel={week.statusLabel}
      />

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
          <AddTimePanel
            days={days}
            today={today}
            entries={week.entries}
            draft={draft}
            error={error}
            onChange={changeDraft}
            onAdd={addEntry}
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
