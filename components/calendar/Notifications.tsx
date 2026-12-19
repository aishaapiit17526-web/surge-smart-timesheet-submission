"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "./api";
import "./calendar.css";

export interface Note {
  id: string;
  type: string;
  title: string;
  body: string;
  commitmentId: string | null;
  /** Set for non-Calendar notifications, e.g. timesheet approvals */
  linkPath?: string | null;
  readAt: string | null;
  createdAt: string;
}

const POLL_MS = 60_000;
const ago = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    timeZone: "Asia/Colombo",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

/**
 * Loads notifications on mount (which also delivers due reminders on the
 * server), then every 60 s while the tab is visible, and immediately when it
 * becomes visible again. Polling stops when the component unmounts (sign-out).
 */
export function useNotifications(limit = 10) {
  const [items, setItems] = useState<Note[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const inFlight = useRef(false);
  const router = useRouter();
  const lastUnread = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const r = await api<{ items: Note[]; unread: number }>(
        `/notifications?limit=${limit}`,
      );
      setItems(r.items);
      setUnread(r.unread);
      // The sidebar badge is rendered on the server; refresh it when the count
      // changes (not on the first load, which already matches it).
      if (lastUnread.current !== null && lastUnread.current !== r.unread) {
        router.refresh();
      }
      lastUnread.current = r.unread;
    } catch {
      /* signed out or offline: try again on the next tick */
    } finally {
      inFlight.current = false;
      setLoaded(true);
    }
  }, [limit, router]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      stop();
      timer = setInterval(refresh, POLL_MS);
    };
    const stop = () => timer && clearInterval(timer);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh();
        start();
      } else stop();
    };
    const first = setTimeout(refresh, 0); // sign-in / page load check
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(first);
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  const markRead = useCallback(
    async (ids: string[] | "all") => {
      await api("/notifications", {
        method: "POST",
        json: ids === "all" ? { all: true } : { ids },
      }).catch(() => undefined);
      await refresh();
    },
    [refresh],
  );

  return { items, unread, loaded, refresh, markRead };
}

function NoteList({
  items,
  onPick,
}: {
  items: Note[];
  onPick: (n: Note) => void;
}) {
  if (!items.length)
    return (
      <p className="sc-empty">
        You&apos;re all caught up. New assignments, responses and reminders will
        appear here.
      </p>
    );
  return (
    <ul className="sc-notes">
      {items.map((n) => (
        <li key={n.id} data-unread={!n.readAt}>
          <button type="button" onClick={() => onPick(n)}>
            <b>
              {!n.readAt && <span className="sc-sr">Unread: </span>}
              {n.title}
            </b>
            <p>{n.body}</p>
            <time dateTime={n.createdAt}>{ago(n.createdAt)}</time>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Header bell with unread count and dropdown. `onOpenCommitment` opens the item in place. */
export function NotificationBell({
  onOpenCommitment,
  refreshKey,
}: {
  onOpenCommitment: (id: string) => void;
  refreshKey?: number;
}) {
  const { items, unread, refresh, markRead } = useNotifications(10);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (refreshKey) refresh();
  }, [refreshKey, refresh]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) =>
      !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div className="sc-bell" ref={box}>
      <button
        type="button"
        className="sc-icon-btn"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={
          unread ? `Notifications, ${unread} unread` : "Notifications"
        }
        onClick={() => setOpen(!open)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {unread > 0 && (
          <span className="sc-bell-count">{unread > 99 ? "99+" : unread}</span>
        )}
      </button>
      {open && (
        <div
          className="sc-dropdown"
          role="dialog"
          aria-label="Notifications"
          onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "4px 8px 8px",
            }}
          >
            <b>Notifications</b>
            <button
              type="button"
              className="sc-link"
              disabled={!unread}
              onClick={() => markRead("all")}
            >
              Mark all as read
            </button>
          </div>
          <NoteList
            items={items}
            onPick={(n) => {
              if (!n.readAt) markRead([n.id]);
              setOpen(false);
              if (n.linkPath) window.location.href = n.linkPath;
              else if (n.commitmentId) onOpenCommitment(n.commitmentId);
            }}
          />
          <div style={{ padding: "8px 8px 2px" }}>
            <a href="/calendar/notifications" className="sc-link">
              View all notifications
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/** Full inbox page. Links re-check access when opened (stale/denied links show a message). */
export function NotificationInbox() {
  const [items, setItems] = useState<Note[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [more, setMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const router = useRouter();

  const load = useCallback(
    async (append: boolean, before?: string) => {
      const qs = new URLSearchParams({
        limit: "30",
        ...(unreadOnly ? { unread: "1" } : {}),
        ...(before ? { before } : {}),
      });
      const r = await api<{ items: Note[] }>(`/notifications?${qs}`).catch(
        () => ({ items: [] as Note[] }),
      );
      setItems((prev) => (append ? [...prev, ...r.items] : r.items));
      setMore(r.items.length === 30);
      setLoaded(true);
    },
    [unreadOnly],
  );

  useEffect(() => {
    const t = setTimeout(() => load(false), 0);
    return () => clearTimeout(t);
  }, [load]);

  const open = async (n: Note) => {
    if (!n.readAt)
      await api("/notifications", {
        method: "POST",
        json: { ids: [n.id] },
      }).catch(() => undefined);
    window.location.href = n.linkPath
      ? n.linkPath
      : n.commitmentId
        ? `/calendar?commitment=${encodeURIComponent(n.commitmentId)}`
        : "/calendar";
  };

  return (
    <div className="sc">
      <div className="sc-head">
        <div>
          <p className="sc-eyebrow">
            <a href="/calendar" className="sc-link">
              Calendar
            </a>
          </p>
          <h1 className="sc-title">Notifications</h1>
        </div>
        <div className="sc-actions">
          <button
            type="button"
            className="sc-btn"
            onClick={async () => {
              await api("/notifications", {
                method: "POST",
                json: { all: true },
              }).catch(() => undefined);
              load(false);
              router.refresh(); // sidebar badge
            }}
          >
            Mark all as read
          </button>
        </div>
      </div>
      <div className="sc-chips" style={{ marginTop: 16 }}>
        <button
          type="button"
          className="sc-chip"
          aria-pressed={!unreadOnly}
          onClick={() => setUnreadOnly(false)}
        >
          All
        </button>
        <button
          type="button"
          className="sc-chip"
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly(true)}
        >
          Unread
        </button>
      </div>
      <div className="sc-panel" style={{ padding: 10 }}>
        {loaded ? (
          <NoteList items={items} onPick={open} />
        ) : (
          <p className="sc-empty">Loading…</p>
        )}
        {more && (
          <div style={{ textAlign: "center", padding: 10 }}>
            <button
              type="button"
              className="sc-btn"
              onClick={() => load(true, items.at(-1)?.createdAt)}
            >
              Load more
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
