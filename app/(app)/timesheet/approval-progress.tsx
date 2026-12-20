"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import {
  HistoryList,
  ToneChip,
  formatMoment,
} from "@/components/approvals/approval-ui";
import { Modal } from "@/components/ui/modal";
import { BUTTON_STYLES } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import {
  checkNewEntry,
  durationHours,
  formatHours,
  formatLongDate,
  type NewEntryInput,
  type TimeEntry,
} from "@/lib/timesheet/week";
import type { StepView, WeekApproval } from "@/server/timesheet-approvals/queries";
import {
  correctEntry,
  recheckRouting,
  removeEntry,
  resubmitTimesheet,
} from "./actions";

const LABEL_CLASS = "text-sub text-xs";
const FIELD_CLASS =
  "focus-ring h-11 w-full rounded-[12px] border border-row-line bg-surface px-3 text-sm text-body";
export const INTERNAL_OPTION = "internal";

export function projectOptions(projects: { id: string; name: string }[]) {
  return [
    { value: INTERNAL_OPTION, label: "Internal work (no project)" },
    ...projects.map((project) => ({ value: project.id, label: project.name })),
  ];
}

/**
 * Where a submitted week is: who has approved, who still has to act, and
 * what happened when. Project reviews run side by side, so they are shown
 * as one parallel group between "Submitted" and the final review.
 */
export function ApprovalProgress({ approval }: { approval: WeekApproval }) {
  const headingId = useId();
  const [message, setMessage] = useState("");
  const [pending, start] = useTransition();
  const firstLevel = approval.steps.filter(
    (step) => step.kind === "PROJECT" || step.kind === "INTERNAL",
  );
  const later = approval.steps.filter(
    (step) => step.kind === "FINAL" || step.kind === "EXCEPTION",
  );
  const approved = approval.steps.filter((step) => step.status === "APPROVED").length;
  const locked = approval.status === "APPROVED";

  function recheck() {
    start(async () => {
      const result = await recheckRouting(approval.timesheetId);
      setMessage(
        !result.ok
          ? result.error
          : result.issues && result.issues.length > 0
            ? `Still blocked: ${result.issues.join(" ")}`
            : "Routing updated. Your reviewers have been told.",
      );
    });
  }

  return (
    <section
      aria-labelledby={headingId}
      className="glass flex flex-col gap-4 rounded-[22px] px-5 py-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={headingId} className="font-heading text-ink m-0 text-base font-semibold">
          Approval progress
        </h3>
        <div className="flex items-center gap-3">
          {approval.steps.length > 0 && (
            <span className="text-sub text-xs">
              {approved} of {approval.steps.length} reviews approved
            </span>
          )}
          <ToneChip tone={approval.tone}>{approval.label}</ToneChip>
        </div>
      </div>

      <p
        role="status"
        className={`m-0 rounded-[14px] px-4 py-3 text-sm ${
          approval.tone === "negative" ? "bg-danger-bg text-ink" : "bg-chip text-ink"
        }`}
      >
        <b className="font-semibold">Next: </b>
        {approval.nextAction}
      </p>

      {approval.steps.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-label="Review steps">
          <TimelineItem done label="Submitted" detail={`Version ${approval.submissionVersion}`} />
          {firstLevel.length > 0 && (
            <li className="border-row-line ml-[7px] border-l-2 pl-5">
              <p className="text-sub m-0 mb-2 text-xs">
                {firstLevel.length > 1 ? "Reviewed in parallel" : "First review"}
              </p>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {firstLevel.map((step) => (
                  <StepRow key={step.id} step={step} />
                ))}
              </ul>
            </li>
          )}
          {later.map((step) => (
            <li key={step.id} className="border-row-line ml-[7px] border-l-2 pl-5">
              <ul className="m-0 list-none p-0">
                <StepRow step={step} />
              </ul>
            </li>
          ))}
          <TimelineItem done={locked} label="Approved and locked" />
        </ol>
      )}

      {approval.canReroute && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={recheck}
            disabled={pending}
            className={BUTTON_STYLES.secondary}
          >
            {pending ? "Checking…" : "Check routing"}
          </button>
          <p role="status" className="text-sub m-0 text-sm">
            {message}
          </p>
        </div>
      )}

      <details className="group">
        <summary className="focus-ring text-link inline-flex min-h-11 cursor-pointer items-center rounded text-sm font-medium">
          Approval history ({approval.history.length})
        </summary>
        <div className="pt-2">
          <HistoryList events={approval.history} />
        </div>
      </details>
    </section>
  );
}

function TimelineItem({ done, label, detail }: { done: boolean; label: string; detail?: string }) {
  return (
    <li className="flex items-center gap-3 text-sm">
      <span
        aria-hidden="true"
        className={`size-4 flex-none rounded-full ${
          done ? "bg-status-active-text" : "border-sub border-2 border-dashed"
        }`}
      />
      <span className={done ? "text-ink font-medium" : "text-sub"}>{label}</span>
      {detail && <span className="text-sub text-xs">{detail}</span>}
      <span className="sr-only">{done ? "(done)" : "(not yet)"}</span>
    </li>
  );
}

function StepRow({ step }: { step: StepView }) {
  return (
    <li className="bg-surface/40 border-row-line flex flex-col gap-1 rounded-[14px] border px-3.5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ink text-sm font-medium">{step.scope}</span>
        <ToneChip tone={step.tone}>{step.statusLabel}</ToneChip>
      </div>
      <p className="text-sub m-0 text-xs">
        {step.reviewerName ?? "No reviewer"} · {step.reviewerRole}
        {step.decidedAt ? ` · ${formatMoment(step.decidedAt)}` : ""}
        {step.overdue ? " · Overdue" : ""}
      </p>
      {step.issue && <p className="text-danger m-0 text-xs">{step.issue}</p>}
      {step.note && !step.issue && <p className="text-sub m-0 text-xs">{step.note}</p>}
      {step.comment && (
        <p className="text-body m-0 text-sm wrap-break-word">“{step.comment}”</p>
      )}
    </li>
  );
}

/**
 * The entries a reviewer sent back: why, what they were, and a form to
 * change or remove each one. Everything else in the week stays locked.
 */
export function CorrectionsPanel({
  approval,
  entries,
  projects,
  days,
  today,
}: {
  approval: WeekApproval;
  entries: TimeEntry[];
  projects: { id: string; name: string }[];
  days: string[];
  today: string;
}) {
  const headingId = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // One card per sent-back entry (an entry can be sent back by two reviewers)
  const byEntry = new Map<string, typeof approval.returns>();
  for (const item of approval.returns) {
    const key = item.entryId ?? `removed:${item.id}`;
    byEntry.set(key, [...(byEntry.get(key) ?? []), item]);
  }
  const anyCorrected = approval.returns.some((item) => item.corrected);

  function resubmit() {
    if (!anyCorrected && note.trim() === "") {
      setError("You haven't changed any entry. Add a message explaining why, or change the entries first.");
      return;
    }
    setError(null);
    start(async () => {
      const result = await resubmitTimesheet(approval.timesheetId, approval.submissionVersion, note);
      if (!result.ok) setError(result.error);
      else setMessage("Corrections resubmitted. Only the reviews affected by your changes open again.");
    });
  }

  function confirmRemove() {
    const entryId = removing;
    if (!entryId) return;
    start(async () => {
      const result = await removeEntry(entryId);
      setRemoving(null);
      if (!result.ok) setError(result.error);
      else setMessage("Entry removed. Resubmit when you're done.");
    });
  }

  return (
    <section
      aria-labelledby={headingId}
      className="glass flex flex-col gap-3 self-start rounded-[22px] px-5 py-5"
    >
      <h2 id={headingId} className="font-heading text-ink m-0 text-base font-semibold">
        Changes requested
      </h2>
      <p className="text-body m-0 text-sm">
        Only these entries can be changed. The rest of the week stays locked.
      </p>

      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {[...byEntry.entries()].map(([key, items]) => {
          const entry = entries.find((e) => e.id === items[0].entryId);
          const first = items[0];
          return (
            <li key={key} className="border-row-line flex flex-col gap-2 rounded-[16px] border p-3">
              <p className="text-ink m-0 text-sm font-medium">
                {formatLongDate(first.previous.date)} · {first.previous.title || "Untitled"}
              </p>
              {items.map((item) => (
                <p key={item.id} className="bg-danger-bg text-ink m-0 rounded-[10px] px-3 py-2 text-sm">
                  <b className="font-semibold">{item.by}:</b> {item.reason}
                </p>
              ))}
              <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                <dt className="text-sub">Was</dt>
                <dd className="text-body m-0">
                  {first.previous.start}–{first.previous.end} · {first.previous.projectName}
                </dd>
                <dt className="text-sub">Now</dt>
                <dd className="text-body m-0">
                  {first.removed || !entry
                    ? "Removed"
                    : `${entry.start}–${entry.end} · ${entry.projectName ?? "Internal work"}${first.corrected ? " (changed)" : ""}`}
                </dd>
              </dl>
              {entry && !first.removed && editing !== entry.id && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(entry.id);
                      setError(null);
                    }}
                    className={`${BUTTON_STYLES.secondary} h-9 px-3.5`}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoving(entry.id)}
                    className={`${BUTTON_STYLES.danger} h-9 px-3.5`}
                  >
                    Remove
                  </button>
                </div>
              )}
              {entry && editing === entry.id && (
                <CorrectionForm
                  entry={entry}
                  projects={projects}
                  days={days}
                  today={today}
                  onDone={(text) => {
                    setEditing(null);
                    setMessage(text);
                  }}
                  onCancel={() => setEditing(null)}
                />
              )}
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${headingId}-note`} className={LABEL_CLASS}>
          Message to reviewers {anyCorrected ? "(optional)" : "(needed if you change nothing)"}
        </label>
        <textarea
          id={`${headingId}-note`}
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className={`${FIELD_CLASS} h-auto resize-none py-2.5`}
        />
      </div>
      {error && (
        <p role="alert" className="text-brand-strong m-0 text-sm font-medium">
          {error}
        </p>
      )}
      <p role="status" className="text-sub m-0 min-h-5 text-sm">
        {message}
      </p>
      <button
        type="button"
        onClick={resubmit}
        disabled={pending}
        className={BUTTON_STYLES.primary}
      >
        {pending ? "Saving…" : "Resubmit corrections"}
      </button>

      <Modal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        labelledBy={`${headingId}-remove`}
        alert
        className="w-[440px]"
      >
        <div className="flex flex-col gap-4 p-6">
          <h2 id={`${headingId}-remove`} className="font-heading text-ink m-0 text-lg font-semibold">
            Remove this entry?
          </h2>
          <p className="text-body m-0 text-sm">
            The time is taken out of this week. Reviewers see what it was in the history.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRemoving(null)} className={BUTTON_STYLES.secondary}>
              Keep it
            </button>
            <button type="button" onClick={confirmRemove} disabled={pending} className={BUTTON_STYLES.danger}>
              Remove entry
            </button>
          </div>
        </div>
      </Modal>
    </section>
  );
}

function CorrectionForm({
  entry,
  projects,
  days,
  today,
  onDone,
  onCancel,
}: {
  entry: TimeEntry;
  projects: { id: string; name: string }[];
  days: string[];
  today: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<NewEntryInput>({
    date: entry.date,
    start: entry.start,
    end: entry.end,
    title: entry.title,
    note: entry.note,
    source: entry.source,
    projectId: entry.projectId ?? null,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const set = <K extends keyof NewEntryInput>(key: K, value: NewEntryInput[K]) =>
    setDraft({ ...draft, [key]: value });

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!days.includes(draft.date)) {
      setError("Pick a day from Monday to Friday of this week.");
      return;
    }
    const problem = checkNewEntry(draft, today);
    if (problem) {
      setError(problem);
      return;
    }
    start(async () => {
      const result = await correctEntry(entry.id, draft);
      if (!result.ok) setError(result.error);
      else onDone(`Saved ${draft.start}–${draft.end}. Resubmit when you're done.`);
    });
  }

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-date`} className={LABEL_CLASS}>
          Date
        </label>
        <input
          id={`${id}-date`}
          type="date"
          min={days[0]}
          max={days[days.length - 1]}
          value={draft.date}
          onChange={(event) => set("date", event.target.value)}
          className={FIELD_CLASS}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-start`} className={LABEL_CLASS}>
            Start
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
            End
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
        Duration: {formatHours(draft.start && draft.end ? durationHours(draft.start, draft.end) : 0)}
      </p>
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-project`} className={LABEL_CLASS}>
          Project
        </span>
        <Select
          aria-labelledby={`${id}-project`}
          value={draft.projectId ?? INTERNAL_OPTION}
          onValueChange={(value) => set("projectId", value === INTERNAL_OPTION ? null : value)}
          options={projectOptions(projects)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className={LABEL_CLASS}>
          Title
        </label>
        <input
          id={`${id}-title`}
          type="text"
          value={draft.title}
          onChange={(event) => set("title", event.target.value)}
          className={FIELD_CLASS}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className={LABEL_CLASS}>
          Note
        </label>
        <textarea
          id={`${id}-note`}
          rows={2}
          value={draft.note}
          onChange={(event) => set("note", event.target.value)}
          className={`${FIELD_CLASS} h-auto resize-none py-2.5`}
        />
      </div>
      {error && (
        <p role="alert" className="text-brand-strong m-0 text-sm font-medium">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={`${BUTTON_STYLES.primary} h-9 px-4 text-sm`}>
          {saving ? "Saving…" : "Save change"}
        </button>
        <button type="button" onClick={onCancel} className={`${BUTTON_STYLES.secondary} h-9 px-3.5`}>
          Cancel
        </button>
      </div>
    </form>
  );
}
