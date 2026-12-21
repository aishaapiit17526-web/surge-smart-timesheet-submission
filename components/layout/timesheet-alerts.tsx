"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/calendar/api";
import { CrossIcon } from "@/components/layout/icons";

interface Alert {
  id: string;
  type: string;
  title: string;
  body: string;
  linkPath?: string | null;
  readAt: string | null;
}

/**
 * Timesheet news that gets a row on the page, not only a line in the
 * notifications:
 * a reviewer asked for changes or approved a week (for the employee), and an
 * employee sent corrections back (for the reviewer).
 */
const ROW_TYPES = new Set([
  "TIMESHEET_CHANGES_REQUESTED",
  "TIMESHEET_APPROVED",
  "TIMESHEET_RESUBMITTED",
]);

const POLL_MS = 60_000;
const MAX_SHOWN = 3;

/**
 * Rows at the top of the page for unread timesheet notifications, in the
 * same glass card style as the hours total. They are checked when a page
 * opens, then every minute while the tab is visible. Dismissing one, or
 * opening it, marks it as read, so it doesn't come back.
 */
export function TimesheetAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const router = useRouter();
  // Closed in this tab, in case marking them as read is still on its way
  const closed = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      const result = await api<{ items: Alert[] }>(
        "/notifications?unread=1&limit=20",
      );
      setAlerts(
        result.items
          .filter(
            (item) =>
              ROW_TYPES.has(item.type) &&
              !item.readAt &&
              !closed.current.has(item.id),
          )
          .slice(0, MAX_SHOWN),
      );
    } catch {
      // Signed out or offline: try again next time
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => timer && clearInterval(timer);
    const start = () => {
      stop();
      timer = setInterval(load, POLL_MS);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        load();
        start();
      } else stop();
    };
    const first = setTimeout(load, 0);
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(first);
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load]);

  async function markRead(id: string) {
    closed.current.add(id);
    setAlerts((current) => current.filter((alert) => alert.id !== id));
    await api("/notifications", { method: "POST", json: { ids: [id] } }).catch(
      () => undefined,
    );
    // The unread number on the Calendar menu item comes from the server
    router.refresh();
  }

  async function open(alert: Alert) {
    await markRead(alert.id);
    if (alert.linkPath) router.push(alert.linkPath);
  }

  return (
    // Always on the page (hidden while empty), so screen readers announce
    // new rows
    <div role="status" aria-live="polite" className="flex flex-col gap-2.5 empty:hidden">
      {alerts.length > 0 && (
        <h2 className="text-sub m-0 text-xs font-semibold tracking-[0.06em] uppercase">
          Notifications
        </h2>
      )}
      {alerts.map((alert) => (
        <section
          key={alert.id}
          aria-label={headline(alert.type)}
          className="glass border-l-brand flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[22px] border-l-4 px-5 py-4"
        >
          <p className="text-ink m-0 min-w-0 flex-1 text-sm">
            <span className="font-semibold">{headline(alert.type)}.</span>{" "}
            <span className="text-body">{alert.body}</span>
          </p>
          <div className="flex flex-none items-center gap-2">
            {alert.linkPath && (
              <button
                type="button"
                onClick={() => open(alert)}
                className="focus-ring bg-ink text-background h-9 rounded-full px-4 text-sm font-semibold"
              >
                {alert.type === "TIMESHEET_RESUBMITTED"
                  ? "Review Timesheet"
                  : "Open Timesheet"}
              </button>
            )}
            <button
              type="button"
              aria-label={`Dismiss: ${headline(alert.type)}`}
              onClick={() => markRead(alert.id)}
              className="focus-ring text-sub grid size-9 place-items-center rounded-full"
            >
              <CrossIcon size={16} />
            </button>
          </div>
        </section>
      ))}
    </div>
  );
}

function headline(type: string): string {
  switch (type) {
    case "TIMESHEET_CHANGES_REQUESTED":
      return "Changes Requested";
    case "TIMESHEET_APPROVED":
      return "Timesheet Approved";
    default:
      return "Timesheet Resubmitted";
  }
}
