"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import {
  ToneChip,
  WarningBadges,
  formatHoursShort,
  formatMoment,
} from "@/components/approvals/approval-ui";
import { ChevronRightIcon } from "@/components/layout/icons";
import { BUTTON_STYLES } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { InboxRow, InboxTab } from "@/server/timesheet-approvals/queries";
import { bulkApprove, type BulkOutcome } from "./actions";

const CELL = "border-t border-row-line px-3 py-3 align-top text-sm";
const HEAD = "text-sub px-3 py-3.5 text-left text-xs font-medium whitespace-nowrap";

const EMPTY: Record<InboxTab, string> = {
  mine: "Nothing is waiting on you",
  others: "Nothing is waiting on others",
  done: "No finished reviews yet",
};

/**
 * The inbox list. In "Waiting on me", rows without warnings can be selected
 * and approved together; the server checks each one again.
 */
export function InboxTable({
  tab,
  rows,
  hasFilters,
  clearHref,
}: {
  tab: InboxTab;
  rows: InboxRow[];
  hasFilters: boolean;
  clearHref: string;
}) {
  const id = useId();
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const [outcomes, setOutcomes] = useState<BulkOutcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const selectable = tab === "mine";
  const eligible = rows.filter((row) => row.bulk.eligible);
  // Rows that left the list (approved, changed) drop out of the selection
  const chosen = eligible.filter((row) => selected.includes(row.timesheetId));
  const allChosen = eligible.length > 0 && chosen.length === eligible.length;

  function toggle(timesheetId: string) {
    setSelected((current) =>
      current.includes(timesheetId)
        ? current.filter((value) => value !== timesheetId)
        : [...current, timesheetId],
    );
  }

  function approveChosen() {
    const targets = chosen.map((row) => ({
      timesheetId: row.timesheetId,
      submissionVersion: row.bulk.submissionVersion,
      steps: row.bulk.steps,
    }));
    start(async () => {
      const result = await bulkApprove(targets);
      setConfirming(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(null);
      setOutcomes(result.outcomes);
      setSelected([]);
    });
  }

  const names = new Map(rows.map((row) => [row.timesheetId, `${row.employeeName}, ${row.weekLabel}`]));
  const succeeded = outcomes?.filter((o) => o.ok).length ?? 0;
  const failed = outcomes?.filter((o) => !o.ok) ?? [];

  return (
    <>
      {selectable && eligible.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sub m-0 text-sm" aria-live="polite">
            {chosen.length === 0
              ? `${eligible.length} of ${rows.length} on this page can be approved together. Rows with warnings need to be opened.`
              : `${chosen.length} selected`}
          </p>
          <button
            type="button"
            disabled={chosen.length === 0 || pending}
            onClick={() => setConfirming(true)}
            className={`${BUTTON_STYLES.primary} disabled:cursor-not-allowed disabled:opacity-50`}
          >
            Approve selected
          </button>
        </div>
      )}

      {outcomes && (
        <div role="status" className="glass flex flex-col gap-1 rounded-[16px] px-4 py-3 text-sm">
          <p className="text-ink m-0 font-medium">
            {succeeded} approved{failed.length ? `, ${failed.length} not approved` : ""}.
          </p>
          {failed.length > 0 && (
            <ul className="text-body m-0 pl-5">
              {failed.map((outcome) => (
                <li key={outcome.timesheetId}>
                  {names.get(outcome.timesheetId) ?? "A timesheet"}: {outcome.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-brand-strong m-0 text-sm font-medium">
          {error}
        </p>
      )}

      <section className="glass rounded-[22px] px-2 py-1.5">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-6 py-12 text-center">
            <p className="text-ink m-0 text-[15px] font-medium">
              {hasFilters ? "No timesheets match these filters" : EMPTY[tab]}
            </p>
            {hasFilters && (
              <Link
                href={clearHref}
                className="focus-ring text-link inline-flex min-h-11 items-center rounded px-2 text-sm font-medium underline underline-offset-2"
              >
                Clear filters
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table aria-label="Timesheets" className="w-full min-w-[980px] border-collapse">
              <thead>
                <tr>
                  {selectable && (
                    <th scope="col" className={`${HEAD} w-10`}>
                      <input
                        type="checkbox"
                        aria-label="Select all that can be approved together"
                        checked={allChosen}
                        disabled={eligible.length === 0}
                        onChange={() =>
                          setSelected(allChosen ? [] : eligible.map((row) => row.timesheetId))
                        }
                        className="focus-ring size-4 accent-[var(--brand-strong)]"
                      />
                    </th>
                  )}
                  <th scope="col" className={HEAD}>Employee</th>
                  <th scope="col" className={HEAD}>Scope</th>
                  <th scope="col" className={HEAD}>Week</th>
                  <th scope="col" className={HEAD}>Your hours</th>
                  <th scope="col" className={HEAD}>Submitted</th>
                  <th scope="col" className={HEAD}>Status</th>
                  <th scope="col" className={HEAD}>Warnings</th>
                  <th scope="col" className={HEAD}>
                    <span className="sr-only">Review</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.timesheetId} className="hover:bg-nav-hover transition-colors">
                    {selectable && (
                      <td className={CELL}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${row.employeeName}, ${row.weekLabel}`}
                          aria-describedby={row.bulk.reason ? `${id}-${row.timesheetId}` : undefined}
                          checked={selected.includes(row.timesheetId) && row.bulk.eligible}
                          disabled={!row.bulk.eligible}
                          onChange={() => toggle(row.timesheetId)}
                          className="focus-ring size-4 accent-[var(--brand-strong)] disabled:opacity-40"
                        />
                        {row.bulk.reason && (
                          <span id={`${id}-${row.timesheetId}`} className="sr-only">
                            {row.bulk.reason}
                          </span>
                        )}
                      </td>
                    )}
                    <td className={CELL}>
                      <span className="flex flex-col">
                        <Link
                          href={`/approvals/${row.timesheetId}`}
                          className="focus-ring text-ink rounded font-medium no-underline hover:underline"
                        >
                          {row.employeeName}
                        </Link>
                        <span className="text-sub text-xs">
                          {row.employeeNo} · {row.department}
                        </span>
                      </span>
                    </td>
                    <td className={`${CELL} text-body max-w-[220px]`}>
                      {row.scope}
                      <span className="text-sub block text-xs">{row.myPart}</span>
                    </td>
                    <td className={`${CELL} text-body whitespace-nowrap`}>{row.weekLabel}</td>
                    <td className={`${CELL} text-body tabular-nums`}>{formatHoursShort(row.hours)}</td>
                    <td className={`${CELL} text-body whitespace-nowrap`}>
                      {formatMoment(row.submittedAt)}
                    </td>
                    <td className={CELL}>
                      <ToneChip tone={row.tone}>{row.statusLabel}</ToneChip>
                    </td>
                    <td className={CELL}>
                      <WarningBadges warnings={row.warnings} />
                    </td>
                    <td className={`${CELL} text-right`}>
                      <Link
                        href={`/approvals/${row.timesheetId}`}
                        className={`${BUTTON_STYLES.secondary} h-9 px-3.5`}
                      >
                        {tab === "mine" ? "Review" : "View"}
                        <ChevronRightIcon size={14} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        labelledBy={`${id}-confirm`}
        describedBy={`${id}-confirm-text`}
        alert
        className="w-[480px]"
      >
        <div className="flex flex-col gap-4 p-6">
          <h2 id={`${id}-confirm`} className="font-heading text-ink m-0 text-lg font-semibold">
            Approve {chosen.length === 1 ? "1 timesheet" : `${chosen.length} timesheets`}?
          </h2>
          <p id={`${id}-confirm-text`} className="text-body m-0 text-sm">
            You approve your part of each one. A week whose last review is yours is locked.
            Each is checked again first; any that changed are skipped and listed.
          </p>
          <ul className="text-body m-0 max-h-48 overflow-y-auto pl-5 text-sm">
            {chosen.map((row) => (
              <li key={row.timesheetId}>
                {row.employeeName}, {row.weekLabel} · {formatHoursShort(row.hours)}
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} className={BUTTON_STYLES.secondary}>
              Cancel
            </button>
            <button type="button" onClick={approveChosen} disabled={pending} className={BUTTON_STYLES.primary}>
              {pending ? "Approving…" : "Approve"}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
