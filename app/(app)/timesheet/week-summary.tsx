import {
  WEEKLY_TARGET_HOURS,
  formatHours,
  overtimeHours,
} from "@/lib/timesheet/week";

/**
 * The first box on the page: hours reported this week against the 40 h
 * target. The red overtime part only appears when the week goes over 40 h.
 */
export function WeekSummary({
  total,
  statusLabel,
}: {
  total: number;
  statusLabel: string;
}) {
  const overtime = overtimeHours(total);
  // The bar is 40 h wide, or wider when there is overtime
  const scale = Math.max(WEEKLY_TARGET_HOURS, total);
  const normalPercent = (Math.min(total, WEEKLY_TARGET_HOURS) / scale) * 100;
  const overtimePercent = (overtime / scale) * 100;

  return (
    <section
      aria-label="Hours this week"
      className="glass flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[22px] px-6 py-4"
    >
      <p className="m-0 flex items-baseline gap-2">
        <span className="font-heading text-ink text-[30px] font-semibold">
          {Math.round(total * 100) / 100}
        </span>
        <span className="text-sub text-sm">of {WEEKLY_TARGET_HOURS} hours</span>
        {overtime > 0 && (
          <span className="text-brand-strong text-sm font-semibold">
            +{formatHours(overtime)} overtime
          </span>
        )}
      </p>

      <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
        <div
          role="img"
          aria-label={
            overtime > 0
              ? `${formatHours(total)} reported, ${formatHours(overtime)} over the ${WEEKLY_TARGET_HOURS} hour target`
              : `${formatHours(total)} of ${WEEKLY_TARGET_HOURS} hours reported`
          }
          className="bg-chip flex h-2 overflow-hidden rounded-full"
        >
          <div
            className="bg-ink h-full rounded-full"
            style={{ width: `${normalPercent}%` }}
          />
          {overtime > 0 && (
            <div
              className="bg-brand ml-[3px] h-full origin-left rounded-full motion-safe:animate-[grow-x_0.9s_ease-out_both]"
              style={{ width: `${overtimePercent}%` }}
            />
          )}
        </div>
        {overtime > 0 && (
          <div className="text-sub flex justify-between text-xs">
            <span>0 h</span>
            <span
              className="relative"
              style={{ left: `${(WEEKLY_TARGET_HOURS / scale) * 100 - 100}%` }}
            >
              {WEEKLY_TARGET_HOURS} h target
            </span>
          </div>
        )}
      </div>

      <span className="bg-chip text-sub inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs">
        <span aria-hidden="true" className="bg-ink size-2" />
        {statusLabel}
      </span>
    </section>
  );
}
