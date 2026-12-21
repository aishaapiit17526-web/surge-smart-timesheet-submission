"use client";

import { useId, useState, useTransition } from "react";
import {
  HistoryList,
  Panel,
  ToneChip,
  formatHoursShort,
  formatMoment,
} from "@/components/approvals/approval-ui";
import { CalendarIcon } from "@/components/layout/icons";
import { PageHeader } from "@/components/layout/page-header";
import { BUTTON_STYLES } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { showToast } from "@/components/ui/toast";
import { APPROVAL_RULES } from "@/lib/timesheet/approval-rules";
import { formatLongDate } from "@/lib/timesheet/week";
import type { MyStep, ReviewDetail } from "@/server/timesheet-approvals/queries";
import { approveReview, requestReviewChanges } from "../actions";

const CELL = "border-t border-row-line px-3 py-2.5 align-top text-sm";
const HEAD = "text-sub px-3 py-3 text-left text-xs font-medium whitespace-nowrap";
const FIELD =
  "focus-ring w-full rounded-[12px] border border-field-border bg-field-bg px-3 py-2.5 text-sm text-body";

/** A bar showing a share of a maximum: a plain visual, the number is next to it */
function Bar({ value, max, alert = false }: { value: number; max: number; alert?: boolean }) {
  const width = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <span aria-hidden="true" className="bg-chip block h-1.5 w-full min-w-16 overflow-hidden rounded-full">
      <span
        className={`block h-full rounded-full ${alert ? "bg-danger" : "bg-status-active-text"}`}
        style={{ width: `${width}%` }}
      />
    </span>
  );
}

/** The toast when a review is approved but the week isn't finished */
function approvedText(steps: MyStep[]): string {
  if (steps.length !== 1) return `${steps.length} reviews approved`;
  switch (steps[0].kind) {
    case "PROJECT":
      return `${steps[0].scope} hours approved`;
    case "INTERNAL":
      return "Internal work approved";
    case "FINAL":
      return "Final review approved";
    case "EXCEPTION":
      return "HR policy exception approved";
  }
}

/**
 * One submitted week as the reviewer may see it. A Project Manager sees
 * their projects' entries in full and only daily totals for other work.
 * The final reviewer (Department Head or senior reviewer) sees the whole
 * week with every project's review status.
 */
export function ReviewScreen({ detail }: { detail: ReviewDetail }) {
  const id = useId();
  const [comment, setComment] = useState("");
  const [confirm, setConfirm] = useState<MyStep[] | null>(null);
  const [changesFor, setChangesFor] = useState<MyStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const full = detail.view === "full";
  const maxDay = Math.max(APPROVAL_RULES.longDayHours + 2, ...detail.days.map((d) => d.total));

  const finalStep = detail.actionable.find((step) => step.kind === "FINAL");
  const approveAllLabel = detail.completesOnApprove
    ? "Approve and finalize"
    : finalStep
      ? "Approve final review"
      : detail.actionable.length > 1
        ? `Approve all ${detail.actionable.length}`
        : "Approve project hours";

  function approve(steps: MyStep[]) {
    start(async () => {
      const result = await approveReview(
        {
          timesheetId: detail.timesheetId,
          submissionVersion: detail.submissionVersion,
          steps: steps.map((step) => ({ id: step.id, version: step.version })),
        },
        comment,
      );
      setConfirm(null);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(null);
      setComment("");
      showToast({ text: result.finalized ? "Approved" : approvedText(steps) });
    });
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Time approvals", href: "/approvals" },
          { label: detail.employee.name },
        ]}
        title={detail.employee.name}
        description={`${detail.employee.jobTitle} · ${detail.employee.department} · ${detail.weekLabel}`}
        actions={<ToneChip tone={detail.tone}>{detail.statusLabel}</ToneChip>}
      />

      {error && (
        <p role="alert" className="bg-danger-bg text-ink m-0 rounded-[14px] px-4 py-3 text-sm">
          {error}
        </p>
      )}

      {detail.warnings.length > 0 && (
        <section aria-label="Warnings" className="glass border-danger rounded-[18px] border-l-4 px-5 py-3">
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {detail.warnings.map((warning) => (
              <li key={warning.code} className="text-body">
                <b className={`font-semibold ${warning.code === "LONG_DAY" ? "text-ink" : "text-danger"}`}>
                  {warning.label}:
                </b>{" "}
                {warning.detail}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Summary" className="glass grid grid-cols-2 gap-4 rounded-[22px] px-5 py-4 desktop:grid-cols-5">
        <Fact label="Employee no." value={detail.employee.employeeNo} />
        <Fact label="Submitted" value={formatMoment(detail.submittedAt) || "—"} />
        <Fact label="Version" value={detail.resubmitted ? `${detail.submissionVersion} (resubmitted)` : String(Math.max(1, detail.submissionVersion))} />
        <Fact label={full ? "Recorded this week" : "Hours you review"} value={formatHoursShort(full ? detail.totals.all : detail.totals.reviewed)} />
        {full ? (
          <Fact
            label="Week in My timesheet"
            value={`${formatHoursShort(detail.totals.reported)} of ${formatHoursShort(detail.totals.weeklyTarget)}`}
          />
        ) : (
          <Fact label="All recorded hours" value={formatHoursShort(detail.totals.all)} />
        )}
      </section>

      {/* Two columns only when there's room for the tables; otherwise the
          decision comes first */}
      <div className="grid gap-[22px] min-[1280px]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-[22px]">
          <Panel title="Daily hours" id={`${id}-days`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse">
                <thead>
                  <tr>
                    <th scope="col" className={HEAD}>Day</th>
                    {!full && <th scope="col" className={HEAD}>Your projects</th>}
                    {!full && <th scope="col" className={HEAD}>Other work (total only)</th>}
                    <th scope="col" className={HEAD}>Day total</th>
                    <th scope="col" className={`${HEAD} w-1/3`}>
                      <span className="sr-only">Compared with {APPROVAL_RULES.longDayHours} h</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detail.days.map((day) => (
                    <tr key={day.date} className={day.long ? "bg-danger-bg/60" : undefined}>
                      <th scope="row" className={`${CELL} text-ink text-left font-medium whitespace-nowrap`}>
                        {day.label}
                      </th>
                      {!full && <td className={`${CELL} tabular-nums`}>{formatHoursShort(day.reviewed)}</td>}
                      {!full && <td className={`${CELL} text-sub tabular-nums`}>{formatHoursShort(day.other)}</td>}
                      <td className={`${CELL} tabular-nums ${day.long ? "text-danger font-semibold" : ""}`}>
                        {formatHoursShort(day.total)}
                        {day.long && <span className="block text-xs font-normal">Over {APPROVAL_RULES.longDayHours} h</span>}
                      </td>
                      <td className={`${CELL} align-middle`}>
                        <Bar value={day.total} max={maxDay} alert={day.long} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!full && (
              <p className="text-sub m-0 text-xs">
                You see full details only for the projects you review. Other work is shown as daily totals.
              </p>
            )}
          </Panel>

          {detail.projects && (
            <Panel title="Project breakdown" id={`${id}-projects`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] border-collapse">
                  <thead>
                    <tr>
                      <th scope="col" className={HEAD}>Project</th>
                      <th scope="col" className={HEAD}>Reviewer</th>
                      <th scope="col" className={HEAD}>Status</th>
                      <th scope="col" className={HEAD}>Hours</th>
                      <th scope="col" className={HEAD}>Approved</th>
                      <th scope="col" className={`${HEAD} w-1/5`}>Share of week</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.projects.map((project) => (
                      <tr key={project.key}>
                        <th scope="row" className={`${CELL} text-ink text-left font-medium`}>{project.name}</th>
                        <td className={`${CELL} text-body`}>{project.reviewer}</td>
                        <td className={CELL}><ToneChip tone={project.tone}>{project.status}</ToneChip></td>
                        <td className={`${CELL} tabular-nums whitespace-nowrap`}>{formatHoursShort(project.hours)}</td>
                        <td className={`${CELL} tabular-nums whitespace-nowrap`}>{formatHoursShort(project.approvedHours)}</td>
                        <td className={`${CELL} align-middle`}>
                          <span className="flex items-center gap-2">
                            <Bar value={project.hours} max={detail.totals.all} />
                            <span className="text-sub text-xs tabular-nums">
                              {detail.totals.all > 0 ? Math.round((project.hours / detail.totals.all) * 100) : 0}%
                            </span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-sub m-0 text-xs">
                Planned hours per project aren&apos;t recorded in the system yet, so planned and actual
                can&apos;t be compared. The weekly target is the one My timesheet uses.
              </p>
            </Panel>
          )}

          <Panel title={full ? "Entries" : "Entries for your projects"} id={`${id}-entries`}>
            {detail.entries.length === 0 ? (
              <p className="text-sub m-0 text-sm">No entries you can see.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] border-collapse">
                  <thead>
                    <tr>
                      <th scope="col" className={HEAD}>Date</th>
                      <th scope="col" className={HEAD}>Time</th>
                      <th scope="col" className={HEAD}>Duration</th>
                      <th scope="col" className={HEAD}>Project</th>
                      <th scope="col" className={HEAD}>Activity</th>
                      <th scope="col" className={HEAD}>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.entries.map((entry) => (
                      <tr key={entry.id}>
                        <td className={`${CELL} whitespace-nowrap`}>{formatLongDate(entry.date)}</td>
                        <td className={`${CELL} tabular-nums whitespace-nowrap`}>
                          {entry.start && entry.end ? `${entry.start}–${entry.end}` : "—"}
                        </td>
                        <td className={`${CELL} tabular-nums whitespace-nowrap`}>
                          {entry.calendarHours > 0 ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="text-sub flex"
                                title={`${formatHoursShort(entry.calendarHours)} added from the calendar`}
                              >
                                <CalendarIcon size={14} />
                              </span>
                              {formatHoursShort(entry.hours)}
                              <span className="sr-only">
                                , {formatHoursShort(entry.calendarHours)} of it from the calendar
                              </span>
                            </span>
                          ) : (
                            formatHoursShort(entry.hours)
                          )}
                        </td>
                        <td className={`${CELL} text-body`}>{entry.projectName}</td>
                        <td className={`${CELL} max-w-[320px]`}>
                          <p className="text-ink m-0 font-medium wrap-break-word">{entry.title || "Untitled"}</p>
                          {entry.calendarNotes ? (
                            <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                              {entry.calendarNotes.map((note, index) => (
                                <li key={index} className="text-body flex items-start gap-1.5 text-xs">
                                  {note.fromCalendar && (
                                    <span title="From the calendar" className="text-sub mt-px flex flex-none">
                                      <CalendarIcon size={13} />
                                      <span className="sr-only">From the calendar:</span>
                                    </span>
                                  )}
                                  <span className="wrap-break-word">
                                    {formatHoursShort(note.hours)} · {note.text}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            entry.description && (
                              <p className="text-body m-0 text-xs wrap-break-word">{entry.description}</p>
                            )
                          )}
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {entry.returned && <ToneChip tone="negative">Sent back</ToneChip>}
                            {entry.previous && <ToneChip tone="neutral">Corrected</ToneChip>}
                            {entry.edited && !entry.previous && <ToneChip tone="neutral">Edited</ToneChip>}
                          </div>
                          {entry.returned && (
                            <p className="text-sub m-0 mt-1 text-xs">
                              {entry.returned.by}: “{entry.returned.reason}”
                            </p>
                          )}
                          {entry.previous && (
                            <p className="text-sub m-0 mt-1 text-xs">
                              Was: {entry.previous.date} {entry.previous.start}–{entry.previous.end} ·{" "}
                              {entry.previous.projectName} · {entry.previous.title}
                            </p>
                          )}
                        </td>
                        <td className={`${CELL} text-body whitespace-nowrap`}>{entry.source}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        <div className="order-first flex min-w-0 flex-col gap-[22px] self-start min-[1280px]:order-none">
          <Panel title="Your decision" id={`${id}-decision`}>
            {detail.actionable.length === 0 ? (
              <p className="text-body m-0 text-sm">{detail.blockedReason}</p>
            ) : (
              <>
                <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
                  {detail.actionable.map((step) => (
                    <li key={step.id} className="text-body">
                      Waiting on you: <b className="text-ink font-medium">{step.scope}</b>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-comment`} className="text-sub text-xs">
                    Comment (optional)
                  </label>
                  <textarea
                    id={`${id}-comment`}
                    rows={2}
                    maxLength={2000}
                    value={comment}
                    onChange={(event) => setComment(event.target.value)}
                    className={`${FIELD} resize-none`}
                  />
                </div>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirm(detail.actionable)}
                  className={BUTTON_STYLES.primary}
                >
                  {approveAllLabel}
                </button>
                {/* The same PM on several projects decides each one on its own (rule 3) */}
                {detail.actionable.length > 1 &&
                  !finalStep &&
                  detail.actionable.map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      disabled={pending}
                      onClick={() => setConfirm([step])}
                      className={BUTTON_STYLES.secondary}
                    >
                      Approve {step.scope} only
                    </button>
                  ))}
                {detail.actionable.map((step) => (
                  <button
                    key={`changes-${step.id}`}
                    type="button"
                    disabled={pending}
                    onClick={() => setChangesFor(step)}
                    className={BUTTON_STYLES.danger}
                  >
                    Request changes{detail.actionable.length > 1 ? `: ${step.scope}` : ""}
                  </button>
                ))}
              </>
            )}
          </Panel>

          <Panel title={full ? "Review steps" : "Your reviews"} id={`${id}-steps`}>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {detail.steps.map((step) => (
                <li key={step.id} className="border-row-line flex flex-col gap-1 rounded-[14px] border px-3 py-2.5">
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
                  {step.comment && <p className="text-body m-0 text-xs wrap-break-word">“{step.comment}”</p>}
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Activity" id={`${id}-history`}>
            <HistoryList events={detail.history} />
          </Panel>
        </div>
      </div>

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        labelledBy={`${id}-confirm`}
        alert
        className="w-[460px]"
      >
        <div className="flex flex-col gap-4 p-6">
          <h2 id={`${id}-confirm`} className="font-heading text-ink m-0 text-lg font-semibold">
            {detail.completesOnApprove && confirm?.length === detail.actionable.length
              ? "Approve and lock this week?"
              : "Approve these hours?"}
          </h2>
          <p className="text-body m-0 text-sm">
            {confirm?.map((step) => step.scope).join(", ")} for {detail.employee.name},{" "}
            {detail.weekLabel}.
            {detail.completesOnApprove && confirm?.length === detail.actionable.length
              ? " This is the last review, so the week will be locked."
              : ""}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirm(null)} className={BUTTON_STYLES.secondary}>
              Cancel
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => confirm && approve(confirm)}
              className={BUTTON_STYLES.primary}
            >
              {pending ? "Approving…" : "Approve"}
            </button>
          </div>
        </div>
      </Modal>

      {changesFor && (
        <ChangesDialog
          step={changesFor}
          detail={detail}
          onClose={() => setChangesFor(null)}
          onDone={(text) => {
            setChangesFor(null);
            setError(null);
            showToast({ text });
          }}
        />
      )}
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-sub text-xs">{label}</span>
      <span className="text-ink text-sm font-medium tabular-nums">{value}</span>
    </div>
  );
}

/** Pick the entries to send back and say why. Nothing else unlocks. */
function ChangesDialog({
  step,
  detail,
  onClose,
  onDone,
}: {
  step: MyStep;
  detail: ReviewDetail;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const entries = detail.entries.filter((entry) => step.entryIds.includes(entry.id));
  const min = APPROVAL_RULES.minChangeReasonLength;

  function send() {
    if (chosen.length === 0) {
      setError("Choose at least one entry that needs changes.");
      return;
    }
    if (reason.trim().length < min) {
      setError(`Explain what needs to change (at least ${min} characters).`);
      return;
    }
    start(async () => {
      const result = await requestReviewChanges(
        {
          timesheetId: detail.timesheetId,
          submissionVersion: detail.submissionVersion,
          steps: [{ id: step.id, version: step.version }],
        },
        reason,
        chosen,
      );
      if (!result.ok) setError(result.error);
      else onDone(`Changes requested on ${chosen.length === 1 ? "1 entry" : `${chosen.length} entries`}`);
    });
  }

  return (
    <Modal open onClose={onClose} labelledBy={`${id}-title`} className="w-[620px]">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="flex max-h-[calc(100dvh-64px)] flex-col gap-4 overflow-y-auto p-6"
      >
        <h2 id={`${id}-title`} className="font-heading text-ink m-0 text-lg font-semibold">
          Request changes: {step.scope}
        </h2>
        <p className="text-body m-0 text-sm">
          Only the entries you choose unlock for {detail.employee.name}. Other approved work stays
          approved.
        </p>
        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="text-sub mb-1 text-xs">Entries that need changes</legend>
          {entries.map((entry) => (
            <label
              key={entry.id}
              className="hover:bg-nav-hover flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] px-2 py-2 text-sm"
            >
              <input
                type="checkbox"
                checked={chosen.includes(entry.id)}
                onChange={() =>
                  setChosen((current) =>
                    current.includes(entry.id)
                      ? current.filter((value) => value !== entry.id)
                      : [...current, entry.id],
                  )
                }
                className="focus-ring mt-0.5 size-4 accent-[var(--brand-strong)]"
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-ink font-medium">
                  {formatLongDate(entry.date)} · {entry.start}–{entry.end} · {formatHoursShort(entry.hours)}
                </span>
                <span className="text-body wrap-break-word">
                  {entry.title || "Untitled"} · {entry.projectName}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-reason`} className="text-sub text-xs">
            What needs to change (required)
          </label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            maxLength={2000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className={`${FIELD} resize-none`}
          />
        </div>
        {error && (
          <p role="alert" className="text-brand-strong m-0 text-sm font-medium">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={BUTTON_STYLES.secondary}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={BUTTON_STYLES.danger}>
            {pending ? "Sending…" : "Send back for changes"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
