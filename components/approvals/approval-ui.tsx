import type { ReactNode } from "react";
import { BlockedIcon, CheckIcon, HistoryIcon, InfoIcon } from "@/components/layout/icons";
import type { StatusTone } from "@/lib/timesheet/approval-status";
import type { HistoryEvent, Warning } from "@/server/timesheet-approvals/queries";

/*
 * Small pieces shared by Time approvals and My timesheet, in the app's
 * existing pill and panel styles (see app/(app)/hr/employees/status-pill.tsx).
 * Colour is never the only signal: every chip has words, and most an icon.
 */

const PILL =
  "inline-flex items-center gap-1.5 rounded-full text-[13px] leading-5 whitespace-nowrap";

const TONES: Record<StatusTone, string> = {
  positive: "bg-status-active-bg text-status-active-text px-[11px] py-0.5",
  negative: "bg-danger-bg text-danger px-[11px] py-0.5",
  waiting: "border border-dashed border-sub text-body px-2.5 py-px",
  neutral: "bg-chip text-body px-[11px] py-0.5",
};

export function ToneChip({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <span className={`${PILL} ${TONES[tone]}`}>
      {tone === "positive" && <CheckIcon size={13} />}
      {tone === "negative" && <BlockedIcon size={13} />}
      {children}
    </span>
  );
}

/** Warnings as small red-outlined labels; the detail is in the title and for screen readers */
export function WarningBadges({ warnings }: { warnings: Warning[] }) {
  if (warnings.length === 0) return <span className="text-sub text-[13px]">None</span>;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {warnings.map((warning) => (
        <li key={warning.code}>
          <span
            title={warning.detail}
            // A long day is a neutral note, not a problem
            className={`${PILL} ${
              warning.code === "LONG_DAY"
                ? "border-field-border text-body"
                : "border-danger text-danger"
            } border px-2 py-px text-xs`}
          >
            <InfoIcon size={12} />
            {warning.label}
            <span className="sr-only">: {warning.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** "Fri 11 Dec, 17:30" in Sri Lanka time */
export function formatMoment(isoString: string | null): string {
  if (!isoString) return "";
  return new Date(isoString).toLocaleString("en-GB", {
    timeZone: "Asia/Colombo",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

export function formatHoursShort(hours: number): string {
  return `${Math.round(hours * 100) / 100} h`;
}

/** Chronological approval history, oldest first */
export function HistoryList({ events }: { events: HistoryEvent[] }) {
  if (events.length === 0) {
    return <p className="text-sub m-0 text-sm">No approval history yet.</p>;
  }
  return (
    <ol className="m-0 flex list-none flex-col gap-0 p-0">
      {events.map((event) => (
        <li
          key={event.id}
          className="border-row-line flex gap-3 border-t py-3 first:border-t-0 first:pt-0"
        >
          <span className="text-sub mt-0.5 flex">
            <HistoryIcon size={16} />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5 text-sm">
            <p className="text-ink m-0">
              <b className="font-semibold">{event.actor}</b>{" "}
              <span className="text-sub">({event.role})</span> {event.action.toLowerCase()}
              {event.scope ? <> · {event.scope}</> : null}
            </p>
            <p className="text-sub m-0 text-xs">
              <time dateTime={event.at}>{formatMoment(event.at)}</time>
              {event.fromStatus && event.toStatus
                ? ` · ${event.fromStatus} → ${event.toStatus}`
                : event.toStatus
                  ? ` · ${event.toStatus}`
                  : ""}
            </p>
            {event.comment && (
              <p className="text-body m-0 mt-1 text-sm wrap-break-word">“{event.comment}”</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A labelled glass panel, the app's standard section */
export function Panel({
  title,
  id,
  actions,
  children,
}: {
  title: string;
  id: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="glass flex flex-col gap-4 rounded-[22px] px-5 py-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={id} className="font-heading text-ink m-0 text-base font-semibold">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
