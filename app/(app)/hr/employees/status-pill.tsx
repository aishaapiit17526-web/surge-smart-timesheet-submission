import { BlockedIcon } from "@/components/layout/icons";
import { STATUS_LABELS, type EmployeeStatus } from "@/lib/employees";

const PILL =
  "inline-flex items-center gap-[7px] rounded-full text-[13px] whitespace-nowrap";

/**
 * Active: green glowing dot. Not signed in yet: dashed outline and a hollow
 * dot. Deactivated: crossed-out circle. The text always says which.
 */
export function StatusPill({ status }: { status: EmployeeStatus }) {
  const label = STATUS_LABELS[status];

  if (status === "active") {
    return (
      <span
        className={`${PILL} bg-status-active-bg text-status-active-text px-[11px] py-1`}
      >
        <span
          aria-hidden="true"
          className="status-bulb size-2 flex-none rounded-full"
        />
        {label}
      </span>
    );
  }

  if (status === "not-signed-in") {
    return (
      <span
        className={`${PILL} border-sub text-body border border-dashed px-2.5 py-[3px]`}
      >
        <span
          aria-hidden="true"
          className="size-2 flex-none rounded-full shadow-[inset_0_0_0_1.5px_var(--text)]"
        />
        {label}
      </span>
    );
  }

  return (
    <span className={`${PILL} bg-chip text-body px-[11px] py-1`}>
      <BlockedIcon size={13} />
      {label}
    </span>
  );
}
