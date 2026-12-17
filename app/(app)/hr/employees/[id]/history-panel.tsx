import { BlockedIcon, HistoryIcon, PlusIcon } from "@/components/layout/icons";
import {
  describeHistoryEntry,
  EMPLOYEE_AUDIT_ACTIONS,
  formatHistoryTime,
} from "@/lib/employees";
import type { getEmployeeHistory } from "@/server/employees";

type HistoryEntry = Awaited<ReturnType<typeof getEmployeeHistory>>[number];

function EntryIcon({ action }: { action: string }) {
  if (action === EMPLOYEE_AUDIT_ACTIONS.created) return <PlusIcon size={15} />;
  if (action === EMPLOYEE_AUDIT_ACTIONS.deactivated) {
    return <BlockedIcon size={15} />;
  }
  return <HistoryIcon />;
}

/** What changed, who changed it and when, newest first */
export function HistoryPanel({ entries }: { entries: HistoryEntry[] }) {
  return (
    <section
      aria-labelledby="history-heading"
      className="glass flex flex-col gap-3 rounded-[22px] px-[22px] py-5"
    >
      <h2
        id="history-heading"
        className="font-heading text-ink m-0 text-[17px] font-semibold"
      >
        History
      </h2>

      {entries.length === 0 ? (
        <p className="text-sub m-0 text-[13px] leading-[1.45]">
          No changes recorded yet.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {entries.map((entry) => (
            <li key={entry.id} className="flex gap-2.5">
              <span className="text-sub mt-0.5 flex">
                <EntryIcon action={entry.action} />
              </span>
              <span className="text-body min-w-0 text-[13px] leading-[1.45] wrap-anywhere">
                {describeHistoryEntry(entry.action, entry.details).map(
                  (line, index) => (
                    <span key={index} className="block">
                      {line}
                    </span>
                  ),
                )}
                <span className="text-sub block">
                  {entry.actor.fullName} ·{" "}
                  <time dateTime={entry.createdAt.toISOString()}>
                    {formatHistoryTime(entry.createdAt)}
                  </time>
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
