import { useId, type FormEvent } from "react";
import { Select } from "@/components/ui/select";
import { INTERNAL_OPTION, projectOptions } from "./approval-progress";
import {
  canLogTime,
  dateParts,
  durationHours,
  formatHours,
  formatLongDate,
  hoursOnDate,
  type EntrySource,
  type NewEntryInput,
  type TimeEntry,
} from "@/lib/timesheet/week";

const LABEL_CLASS = "text-sub text-xs";
const FIELD_CLASS =
  "focus-ring h-11 w-full rounded-[12px] border border-row-line bg-surface px-3 text-sm text-body";

interface AddTimePanelProps {
  days: string[];
  today: string;
  entries: TimeEntry[];
  /** The person's active projects; the time goes to its reviewer */
  projects: { id: string; name: string }[];
  draft: NewEntryInput;
  error: string | null;
  /** True while the entry is being saved */
  saving: boolean;
  onChange: (draft: NewEntryInput) => void;
  onAdd: () => void;
}

/** Names for the source chip, e.g. "From Outlook" */
const SOURCE_NAMES: Record<EntrySource, string> = {
  MANUAL: "you",
  JIRA: "Jira",
  GITHUB: "GitHub",
  OUTLOOK: "Outlook",
  CALENDAR: "your calendar",
};

/** The "Add to time report" form: date, start and end time, title and note. */
export function AddTimePanel({
  days,
  today,
  entries,
  projects,
  draft,
  error,
  saving,
  onChange,
  onAdd,
}: AddTimePanelProps) {
  const id = useId();
  const errorId = `${id}-error`;
  // Only today and earlier days of this week can take time
  const dateOptions = days.filter((date) => canLogTime(date, today));
  // The date picker only allows Monday of this week up to today (or Friday
  // for a past week)
  const firstDay = days[0];
  const lastDay = dateOptions[dateOptions.length - 1] ?? firstDay;
  const duration =
    draft.start && draft.end ? durationHours(draft.start, draft.end) : 0;
  // The day's hours if this entry is added (overlaps count once, and the
  // paid break is included)
  const dayAfter =
    duration > 0
      ? hoursOnDate([...entries, { id: "new", ...draft }], draft.date)
      : hoursOnDate(entries, draft.date);
  // Time from a connected tool must have a note; typed-in time doesn't
  const fromConnector = draft.source !== "MANUAL";

  function set<K extends keyof NewEntryInput>(key: K, value: NewEntryInput[K]) {
    onChange({ ...draft, [key]: value });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onAdd();
  }

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="glass flex flex-col gap-3 self-start rounded-[22px] px-5 py-5"
    >
      <h2
        id={`${id}-heading`}
        className="font-heading text-ink m-0 text-base font-semibold"
      >
        Add to time report
      </h2>
      {fromConnector && (
        <span className="bg-chip text-sub self-start rounded-full px-2.5 py-1 text-xs">
          From {SOURCE_NAMES[draft.source]}
        </span>
      )}

      <form
        onSubmit={handleSubmit}
        noValidate
        aria-describedby={error ? errorId : undefined}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-date`} className={LABEL_CLASS}>
            Date
          </label>
          <input
            id={`${id}-date`}
            type="date"
            min={firstDay}
            max={lastDay}
            value={draft.date}
            onChange={(event) => set("date", event.target.value)}
            className={FIELD_CLASS}
          />
          <span className="text-sub text-[11px]">
            {draft.date ? `${formatLongDate(draft.date)} · ` : ""}
            Today or an earlier day in this week
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-start`} className={LABEL_CLASS}>
              Start time
            </label>
            <input
              id={`${id}-start`}
              type="time"
              step={900}
              value={draft.start}
              onChange={(event) => set("start", event.target.value)}
              className={FIELD_CLASS}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-end`} className={LABEL_CLASS}>
              End time
            </label>
            <input
              id={`${id}-end`}
              type="time"
              step={900}
              value={draft.end}
              onChange={(event) => set("end", event.target.value)}
              className={FIELD_CLASS}
            />
          </div>
        </div>
        <p className="text-sub m-0 text-xs">
          Duration:{" "}
          <b className="text-ink font-semibold">{formatHours(duration)}</b>
        </p>

        {projects.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span id={`${id}-project`} className={LABEL_CLASS}>
              Project
            </span>
            <Select
              aria-labelledby={`${id}-project`}
              placeholder="Choose a project"
              value={
                draft.projectId === undefined
                  ? ""
                  : (draft.projectId ?? INTERNAL_OPTION)
              }
              onValueChange={(value) =>
                set("projectId", value === INTERNAL_OPTION ? null : value)
              }
              options={projectOptions(projects)}
            />
            <span className="text-sub text-[11px]">
              Decides who approves this time
            </span>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-title`} className={LABEL_CLASS}>
            Title
          </label>
          <input
            id={`${id}-title`}
            type="text"
            value={draft.title}
            placeholder="e.g. EduTrack login page"
            onChange={(event) => set("title", event.target.value)}
            className={FIELD_CLASS}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-note`} className={LABEL_CLASS}>
            Note{" "}
            {fromConnector ? (
              <span className="text-brand-strong">(required)</span>
            ) : (
              "(optional)"
            )}
          </label>
          <textarea
            id={`${id}-note`}
            rows={3}
            value={draft.note}
            placeholder="What did you work on?"
            onChange={(event) => set("note", event.target.value)}
            className={`${FIELD_CLASS} h-auto resize-none py-2.5`}
          />
        </div>

        {error && (
          <p
            id={errorId}
            role="alert"
            className="text-brand-strong m-0 text-sm font-medium"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={saving}
          className="focus-ring bg-brand-strong mt-1 inline-flex h-11 items-center justify-center gap-2 rounded-full text-sm font-semibold text-white disabled:opacity-60"
        >
          {saving ? (
            "Saving…"
          ) : (
            <>
              <span aria-hidden="true">+</span> Add to time report
            </>
          )}
        </button>

        {draft.date && (
          <p className="text-sub m-0 text-center text-xs" aria-live="polite">
            {dateParts(draft.date).weekday} will reach {formatHours(dayAfter)}{" "}
            of 8 h
          </p>
        )}
      </form>
    </section>
  );
}

/** Shown in place of the form for submitted and approved weeks. */
export function ReadOnlyPanel({
  submittedNote,
  statusLabel,
  decisionNote,
}: {
  submittedNote: string;
  statusLabel: string;
  decisionNote: string;
}) {
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="glass flex flex-col gap-3 self-start rounded-[22px] px-5 py-5"
    >
      <div className="flex items-center gap-2">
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
          className="text-ink flex-none"
        >
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        <h2
          id={headingId}
          className="font-heading text-ink m-0 text-base font-semibold"
        >
          Read only
        </h2>
      </div>
      <p className="text-body m-0 text-sm">
        This timesheet has been submitted, so its time can&apos;t be changed.
      </p>
      <dl className="m-0 flex flex-col gap-2 text-sm">
        <div>
          <dt className="text-sub text-xs">Status</dt>
          <dd className="text-ink m-0">{statusLabel}</dd>
        </div>
        <div>
          <dt className="text-sub text-xs">Submitted</dt>
          <dd className="text-ink m-0">{submittedNote}</dd>
        </div>
        {decisionNote && (
          <div>
            <dt className="text-sub text-xs">Approver&apos;s note</dt>
            <dd className="text-ink m-0">{decisionNote}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
