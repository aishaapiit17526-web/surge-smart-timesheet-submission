import {
  DAY_END_HOUR,
  DAY_START_HOUR,
  blockPosition,
  canLogTime,
  dateParts,
  durationHours,
  formatHours,
  hoursOnDate,
  toMinutes,
  type CalendarMeeting,
  type NewEntryInput,
  type TimeEntry,
  type TimesheetProject,
} from "@/lib/timesheet/week";

const PX_PER_HOUR = 60;
const HOURS = Array.from(
  { length: DAY_END_HOUR - DAY_START_HOUR + 1 },
  (_, i) => DAY_START_HOUR + i,
);
const COLUMN_HEIGHT = (DAY_END_HOUR - DAY_START_HOUR) * PX_PER_HOUR;

interface WeekCalendarProps {
  days: string[];
  today: string;
  now: string;
  entries: TimeEntry[];
  meetings: CalendarMeeting[];
  projects: TimesheetProject[];
  /** The slot being filled in on the right, outlined in red */
  draft: NewEntryInput;
  /** Submitted and approved weeks: no add buttons and no draft outline */
  readOnly: boolean;
  onPickSlot: (date: string, hour: number) => void;
  onPickMeeting: (meeting: CalendarMeeting) => void;
}

/**
 * Teams-style week view, 09:00 to 17:00. Grey blocks are time already in the
 * report, dashed blocks are meetings not added yet. Any free hour today or
 * earlier is a button that fills in the "Add to time report" form.
 */
export function WeekCalendar({
  days,
  today,
  now,
  entries,
  meetings,
  projects,
  draft,
  readOnly,
  onPickSlot,
  onPickMeeting,
}: WeekCalendarProps) {
  const projectCode = (id: string) =>
    projects.find((project) => project.id === id)?.code ?? "";

  return (
    <section
      aria-label="Week calendar"
      className="glass min-w-0 rounded-[22px] px-4 pt-4 pb-5 sm:px-5"
    >
      <Legend readOnly={readOnly} />

      {/* Wide enough for five readable columns; scrolls sideways on phones */}
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          {/* Day headings */}
          <div className="mb-2 flex pl-12">
            {days.map((date) => (
              <DayHeading
                key={date}
                date={date}
                today={today}
                hours={hoursOnDate(entries, date)}
              />
            ))}
          </div>

          <div className="flex py-2">
            {/* Hour labels */}
            <div
              className="relative w-12 flex-none"
              style={{ height: COLUMN_HEIGHT }}
            >
              {HOURS.map((hour) => (
                <span
                  key={hour}
                  className="text-sub absolute right-2 -translate-y-1/2 text-[11px]"
                  style={{ top: (hour - DAY_START_HOUR) * PX_PER_HOUR }}
                >
                  {hour}:00
                </span>
              ))}
            </div>

            {days.map((date) => (
              <DayColumn
                key={date}
                date={date}
                today={today}
                now={now}
                entries={entries.filter((entry) => entry.date === date)}
                meetings={meetings.filter((meeting) => meeting.date === date)}
                projectCode={projectCode}
                draft={!readOnly && draft.date === date ? draft : null}
                readOnly={readOnly}
                onPickSlot={onPickSlot}
                onPickMeeting={onPickMeeting}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function Legend({ readOnly }: { readOnly: boolean }) {
  return (
    <div className="text-sub mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
      <span className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="bg-chip h-2.5 w-3.5 rounded-[3px]"
        />
        In time report
      </span>
      <span className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="border-sub h-2.5 w-3.5 rounded-[3px] border-[1.5px] border-dashed"
        />
        Meeting, not added yet
      </span>
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="bg-brand h-0.5 w-3.5" />
        Now
      </span>
      <span className="ml-auto">
        {readOnly
          ? "Submitted weeks are read only"
          : "Click a free slot today or earlier to add time"}
      </span>
    </div>
  );
}

function DayHeading({
  date,
  today,
  hours,
}: {
  date: string;
  today: string;
  hours: number;
}) {
  const { weekday, day } = dateParts(date);
  const isToday = date === today;
  const isFuture = !canLogTime(date, today);
  const isShort = !isToday && !isFuture && hours < 8;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2 px-1.5">
      <span
        className={`font-heading inline-flex size-[30px] flex-none items-center justify-center rounded-full text-[15px] font-semibold ${
          isToday ? "bg-brand-strong text-white" : "text-ink"
        }`}
      >
        {day}
      </span>
      <span className="flex flex-col text-xs leading-tight">
        <span className={`font-semibold ${isFuture ? "text-sub" : "text-ink"}`}>
          {weekday}
          {isToday && <span className="sr-only">, today</span>}
        </span>
        {isFuture ? (
          <span className="text-sub">Not yet</span>
        ) : (
          <span className={isShort ? "text-brand-strong" : "text-sub"}>
            {formatHours(hours)}
            {isShort && " · short"}
            {isToday && " · today"}
          </span>
        )}
      </span>
    </div>
  );
}

function DayColumn({
  date,
  today,
  now,
  entries,
  meetings,
  projectCode,
  draft,
  readOnly,
  onPickSlot,
  onPickMeeting,
}: {
  date: string;
  today: string;
  now: string;
  entries: TimeEntry[];
  meetings: CalendarMeeting[];
  projectCode: (id: string) => string;
  draft: NewEntryInput | null;
  readOnly: boolean;
  onPickSlot: (date: string, hour: number) => void;
  onPickMeeting: (meeting: CalendarMeeting) => void;
}) {
  const isToday = date === today;
  const isFuture = !canLogTime(date, today);
  const { weekday, day, month } = dateParts(date);
  // Only outline the draft once it has a real start and end time
  const draftBlock =
    draft &&
    draft.start &&
    draft.end &&
    durationHours(draft.start, draft.end) > 0
      ? blockPosition(draft.start, draft.end, PX_PER_HOUR)
      : null;
  const nowTop = ((toMinutes(now) - DAY_START_HOUR * 60) / 60) * PX_PER_HOUR;

  return (
    <div
      className={`border-row-line relative min-w-0 flex-1 border-l ${
        isToday ? "bg-brand/[0.04]" : ""
      }`}
      style={{
        height: COLUMN_HEIGHT,
        backgroundImage: isFuture
          ? "repeating-linear-gradient(135deg, var(--chip) 0 8px, transparent 8px 16px)"
          : undefined,
      }}
    >
      {/* Hour lines */}
      {HOURS.map((hour) => (
        <div
          key={hour}
          aria-hidden="true"
          className="border-row-line absolute inset-x-0 border-t"
          style={{ top: (hour - DAY_START_HOUR) * PX_PER_HOUR }}
        />
      ))}

      {/* Free slots: a button per hour, shown on hover or keyboard focus */}
      {!isFuture &&
        !readOnly &&
        HOURS.slice(0, -1).map((hour) => (
          <button
            key={hour}
            type="button"
            onClick={() => onPickSlot(date, hour)}
            className="group focus-ring absolute inset-x-1 flex items-center justify-center rounded-[10px]"
            style={{
              top: (hour - DAY_START_HOUR) * PX_PER_HOUR + 2,
              height: PX_PER_HOUR - 4,
            }}
          >
            <span className="bg-ink text-background pointer-events-none rounded-full px-2 py-1 text-[11px] font-semibold opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              + Add to time report
            </span>
            <span className="sr-only">
              Add time on {weekday} {day} {month} at {hour}:00
            </span>
          </button>
        ))}

      {/* Time already in the report */}
      {entries.map((entry) => {
        const { top, height } = blockPosition(
          entry.start,
          entry.end,
          PX_PER_HOUR,
        );
        return (
          <div
            key={entry.id}
            className="bg-chip border-row-line pointer-events-none absolute inset-x-1 z-10 overflow-hidden rounded-[10px] border px-2 py-1.5 text-xs leading-snug"
            style={{ top: top + 2, height: height - 4 }}
          >
            <p className="text-ink m-0 font-semibold">
              <span aria-hidden="true">✓ </span>
              {projectCode(entry.projectId)}
            </p>
            <p className="text-sub m-0">
              {entry.start}–{entry.end} ·{" "}
              {formatHours(durationHours(entry.start, entry.end))}
            </p>
            <p className="text-sub m-0 truncate">{entry.note}</p>
          </div>
        );
      })}

      {/* Meetings that aren't in the report yet */}
      {meetings.map((meeting) => {
        const { top, height } = blockPosition(
          meeting.start,
          meeting.end,
          PX_PER_HOUR,
        );
        return (
          <div
            key={meeting.id}
            className="bg-surface border-sub/50 absolute inset-x-1 z-20 overflow-hidden rounded-[10px] border-[1.5px] border-dashed px-2 py-1.5 text-xs leading-snug"
            style={{ top: top + 2, minHeight: Math.max(height - 4, 70) }}
          >
            <p className="text-ink m-0 truncate font-semibold">
              {meeting.title}
            </p>
            <p className="text-sub m-0 truncate">
              {meeting.start}–{meeting.end} · {meeting.source}
            </p>
            {!readOnly && (
              <button
                type="button"
                onClick={() => onPickMeeting(meeting)}
                className="focus-ring bg-ink text-background mt-1 rounded-full px-2 py-1 text-[11px] font-semibold whitespace-nowrap"
              >
                + Add to time report
                <span className="sr-only">: {meeting.title}</span>
              </button>
            )}
          </div>
        );
      })}

      {/* The slot being filled in on the right */}
      {draft && draftBlock && (
        <div
          aria-hidden="true"
          className="border-brand bg-brand/10 pointer-events-none absolute inset-x-1 z-10 rounded-[10px] border-[1.5px] px-2 py-1.5 text-xs"
          style={{ top: draftBlock.top + 2, height: draftBlock.height - 4 }}
        >
          <p className="text-brand-strong m-0 font-semibold">New entry</p>
          <p className="text-sub m-0">
            {draft.start}–{draft.end} ·{" "}
            {formatHours(durationHours(draft.start, draft.end))}
          </p>
        </div>
      )}

      {/* Red "now" line on today's column */}
      {isToday && (
        <div
          aria-hidden="true"
          className="bg-brand absolute inset-x-0 z-30 h-0.5"
          style={{ top: nowTop }}
        >
          <span className="bg-brand absolute -top-1 -left-1 size-2.5 rounded-full" />
        </div>
      )}

      {isFuture && (
        <p className="text-sub absolute inset-x-2 top-1/2 m-0 -translate-y-1/2 text-center text-xs">
          You can add time once the day starts
        </p>
      )}
    </div>
  );
}
