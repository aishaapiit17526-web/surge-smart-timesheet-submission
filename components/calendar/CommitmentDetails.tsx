"use client";
import { useCallback, useEffect, useState } from "react";
import {
  canScheduleReminders,
  type ReminderTarget,
} from "@/lib/calendar/reminders";
import {
  KIND_LABEL,
  WORK_CATEGORY_LABEL,
  isTimeSpent,
  workOfKind,
} from "@/lib/calendar/kinds";
import { formatColomboTime, formatLongDate } from "@/lib/calendar/time";
import {
  ApiError,
  CATEGORY_LABEL,
  api,
  type Conflict,
  type Detail,
} from "./api";
import { ReminderEditor, UPCOMING_ONLY } from "./ReminderEditor";

const STATUS_TEXT = {
  PENDING: "Awaiting response",
  ACCEPTED: "Accepted",
  DECLINED: "Declined",
} as const;

export function CommitmentDetails({
  id,
  onClose,
  onChanged,
  onEdit,
}: {
  id: string;
  onClose: () => void;
  onChanged: (message: string) => void;
  onEdit: (detail: Detail) => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [missing, setMissing] = useState("");
  const [tab, setTab] = useState<"details" | "reminders">("details");
  const [error, setError] = useState("");
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | "cancel" | "delete">(null);
  const [adding, setAdding] = useState<
    { id: string; fullName: string }[] | null
  >(null);
  const [toAdd, setToAdd] = useState<Set<string>>(new Set());

  const load = useCallback(() => {
    api<Detail>(`/commitments/${id}`)
      .then((d) => {
        setDetail(d);
      })
      .catch((e) =>
        setMissing(
          e instanceof ApiError
            ? e.message
            : "This commitment could not be loaded.",
        ),
      );
  }, [id]);
  useEffect(load, [load]);

  async function run(
    action: () => Promise<unknown>,
    message: string,
    close = false,
  ) {
    setBusy(true);
    setError("");
    setConflicts([]);
    try {
      await action();
      onChanged(message);
      if (close) onClose();
      else load();
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        setConflicts(e.conflicts ?? []);
      } else setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const close = (
    <button
      type="button"
      className="sc-icon-btn"
      onClick={onClose}
      aria-label="Close"
    >
      ✕
    </button>
  );

  if (missing) {
    return (
      <div
        className="sc-overlay"
        onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      >
        <div
          className="sc-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sc-missing"
        >
          <div className="sc-dialog-head">
            <h2 id="sc-missing">Not available</h2>
            {close}
          </div>
          <p>{missing}</p>
          <p className="sc-note">
            It may have been cancelled, or you may no longer have access to it.
          </p>
        </div>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="sc-overlay">
        <div className="sc-dialog" aria-busy="true">
          <p className="sc-note">Loading…</p>
        </div>
      </div>
    );
  }

  const d = detail;
  const p = d.permissions;
  const start = new Date(d.start);
  const end = new Date(d.end);
  const target: ReminderTarget = {
    allDay: d.allDay,
    start,
    dateKey: d.localDate,
  };
  const organizerOffsets = d.sharedReminders.map((r) => r.offsetMinutes);
  const myOffsets = d.myReminders.map((r) => r.offsetMinutes);
  const sentShared = d.sharedReminders
    .filter((r) => r.sent)
    .map((r) => r.offsetMinutes);
  const sentMine = d.myReminders
    .filter((r) => r.sent)
    .map((r) => r.offsetMinutes);
  const upcoming =
    d.status === "ACTIVE" && canScheduleReminders(target, new Date());
  async function saveReminders(scope: "shared" | "mine", offsets: number[]) {
    setBusy(true);
    setError("");
    setConflicts([]);
    try {
      await api(`/commitments/${id}/reminders`, {
        method: "PUT",
        json: { scope, offsets },
      });
      setDetail(await api<Detail>(`/commitments/${id}`));
      onChanged("Reminders updated");
    } catch (e) {
      // Show the specific reason (e.g. "That reminder is already set.").
      setError(
        e instanceof ApiError
          ? (e.fieldErrors?.reminders ?? e.message)
          : "Something went wrong. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const personal = d.category === "PERSONAL";
  const badge = `${CATEGORY_LABEL[d.category]}${d.scope ? ` · ${d.scope.name}` : ""}`;

  async function openAdd() {
    if (!d.scope && d.category !== "COMPANY") return;
    const qs = new URLSearchParams({
      category: d.category,
      ...(d.scope ? { scopeId: d.scope.id } : {}),
    });
    try {
      const r = await api<{ people: { id: string; fullName: string }[] }>(
        `/people?${qs}`,
      );
      const current = new Set(d.participants.map((x) => x.id));
      setAdding(r.people.filter((x) => !current.has(x.id)));
      setToAdd(new Set());
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load people.");
    }
  }

  return (
    <div
      className="sc-overlay"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="sc-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sc-detail-title"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <div className="sc-dialog-head">
          <div>
            <h2 id="sc-detail-title">{d.title}</h2>
            <span className="sc-badge sc-chip" data-cat={d.category}>
              {badge}
            </span>
            {d.status === "CANCELLED" && (
              <span
                className="sc-badge sc-status"
                data-s="DECLINED"
                style={{ marginLeft: 8 }}
              >
                Cancelled
              </span>
            )}
          </div>
          {close}
        </div>

        <div className="sc-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className="sc-tab"
            aria-selected={tab === "details"}
            onClick={() => setTab("details")}
          >
            Details
          </button>
          <button
            type="button"
            role="tab"
            className="sc-tab"
            aria-selected={tab === "reminders"}
            onClick={() => setTab("reminders")}
          >
            Reminders
          </button>
        </div>

        {error && (
          <div className="sc-alert" role="alert">
            {error}
            {conflicts.length > 0 && (
              <ul>
                {conflicts.map((c, i) => (
                  <li key={i}>
                    {c.employeeName}: {c.label},{" "}
                    {formatColomboTime(new Date(c.start))}–
                    {formatColomboTime(new Date(c.end))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {p.readOnlyReason && (
          <p className="sc-alert" role="note">
            This commitment includes people outside your department, so it is
            read-only for you. Contact the project manager to request changes.
          </p>
        )}

        {tab === "details" ? (
          <>
            <dl className="sc-dl">
              <dt>{personal && d.countsAsWork ? "Activity" : "Kind"}</dt>
              <dd>
                {personal && d.countsAsWork
                  ? WORK_CATEGORY_LABEL[d.workCategory ?? workOfKind(d.kind)]
                  : (KIND_LABEL[d.kind] ?? KIND_LABEL.MEETING)}
              </dd>
              {d.workProject && (
                <>
                  <dt>Project</dt>
                  <dd>{d.workProject.name}</dd>
                </>
              )}
              {personal && isTimeSpent(d.kind) && (
                <>
                  <dt>Timesheet</dt>
                  <dd>
                    {d.countsAsWork
                      ? "Work, counted when it's over"
                      : "Private, not counted"}
                  </dd>
                </>
              )}
              <dt>Date</dt>
              <dd>
                {formatLongDate(d.localDate)} {start.getUTCFullYear()}
              </dd>
              <dt>Time</dt>
              <dd>
                {d.allDay
                  ? d.reservesWholeDay
                    ? "All day (time reserved)"
                    : "All day (informational)"
                  : `${formatColomboTime(start)} – ${formatColomboTime(end)}`}
              </dd>
              {d.location && (
                <>
                  <dt>Where</dt>
                  <dd>{d.location}</dd>
                </>
              )}
              <dt>For</dt>
              <dd>
                {personal
                  ? "Only you"
                  : `${d.participantCount} ${d.participantCount === 1 ? "person" : "people"}`}
              </dd>
              {!personal && (
                <>
                  <dt>Organised by</dt>
                  <dd>{d.organiser}</dd>
                </>
              )}
              {d.me && !personal && (
                <>
                  <dt>Your response</dt>
                  <dd>
                    <span className="sc-status" data-s={d.me.status}>
                      {STATUS_TEXT[d.me.status]}
                    </span>
                  </dd>
                </>
              )}
              {d.description && (
                <>
                  <dt>Notes</dt>
                  <dd style={{ whiteSpace: "pre-wrap" }}>{d.description}</dd>
                </>
              )}
            </dl>

            {(p.canManage || p.readOnlyReason) && !personal && (
              <section style={{ marginTop: 18 }} aria-label="Participants">
                <h3 style={{ fontSize: 15, margin: "0 0 4px" }}>
                  Participants
                </h3>
                <ul className="sc-list">
                  {d.participants.map((x) => (
                    <li key={x.id}>
                      <span>
                        {x.fullName}
                        {x.isOrganiser ? " (organiser)" : ""}
                        <br />
                        <span className="sc-note">{x.jobTitle}</span>
                      </span>
                      <span className="sc-status" data-s={x.status}>
                        {STATUS_TEXT[x.status as keyof typeof STATUS_TEXT]}
                      </span>
                      {p.canManage && (
                        <button
                          type="button"
                          className="sc-btn sc-btn-sm sc-btn-danger"
                          disabled={busy}
                          onClick={() =>
                            run(
                              () =>
                                api(
                                  `/commitments/${d.id}/participants?employeeId=${encodeURIComponent(x.id)}`,
                                  { method: "DELETE" },
                                ),
                              `${x.fullName} removed`,
                            )
                          }
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                  {d.hiddenParticipantCount > 0 && (
                    <li>
                      <span className="sc-note">
                        {d.hiddenParticipantCount} other participant
                        {d.hiddenParticipantCount === 1 ? "" : "s"} outside your
                        authority
                      </span>
                    </li>
                  )}
                </ul>
                {p.canManage && !adding && (
                  <button
                    type="button"
                    className="sc-link"
                    style={{ marginTop: 10 }}
                    onClick={openAdd}
                  >
                    Add people
                  </button>
                )}
                {adding && (
                  <div className="sc-box" style={{ marginTop: 10 }}>
                    {adding.length === 0 ? (
                      <p className="sc-note">
                        Everyone eligible is already included.
                      </p>
                    ) : (
                      <div className="sc-pills">
                        {adding.map((x) => (
                          <button
                            key={x.id}
                            type="button"
                            className="sc-pill"
                            aria-pressed={toAdd.has(x.id)}
                            onClick={() =>
                              setToAdd((s) => {
                                const n = new Set(s);
                                if (n.has(x.id)) n.delete(x.id);
                                else n.add(x.id);
                                return n;
                              })
                            }
                          >
                            {x.fullName}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="sc-footer" style={{ marginTop: 10 }}>
                      <button
                        type="button"
                        className="sc-btn sc-btn-sm"
                        onClick={() => setAdding(null)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="sc-btn sc-btn-sm sc-btn-primary"
                        disabled={!toAdd.size || busy}
                        onClick={() =>
                          run(
                            () =>
                              api(`/commitments/${d.id}/participants`, {
                                method: "POST",
                                json: { employeeIds: [...toAdd] },
                              }),
                            "Participants added and notified",
                          ).then(() => setAdding(null))
                        }
                      >
                        Add {toAdd.size || ""}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {confirm && (
              <div className="sc-alert" role="alertdialog" aria-label="Confirm">
                {confirm === "delete"
                  ? "Delete this personal commitment? This cannot be undone."
                  : "Cancel this commitment for everyone? Participants will be notified and their time released."}
                <div className="sc-footer" style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="sc-btn sc-btn-sm"
                    onClick={() => setConfirm(null)}
                  >
                    Keep it
                  </button>
                  <button
                    type="button"
                    className="sc-btn sc-btn-sm sc-btn-primary"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => api(`/commitments/${d.id}`, { method: "DELETE" }),
                        confirm === "delete"
                          ? "Commitment deleted"
                          : "Cancelled. Participants notified.",
                        true,
                      )
                    }
                  >
                    {confirm === "delete" ? "Delete" : "Cancel commitment"}
                  </button>
                </div>
              </div>
            )}

            <div className="sc-footer">
              {p.canRespond && d.me?.status !== "DECLINED" && (
                <button
                  type="button"
                  className="sc-btn"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        api(`/commitments/${d.id}/response`, {
                          method: "POST",
                          json: { response: "DECLINED" },
                        }),
                      "Commitment declined",
                    )
                  }
                >
                  Decline
                </button>
              )}
              {p.canRespond && d.me?.status !== "ACCEPTED" && (
                <button
                  type="button"
                  className="sc-btn"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        api(`/commitments/${d.id}/response`, {
                          method: "POST",
                          json: { response: "ACCEPTED" },
                        }),
                      "Commitment accepted",
                    )
                  }
                >
                  Accept
                </button>
              )}
              {p.canManage && (
                <button
                  type="button"
                  className="sc-btn sc-btn-danger"
                  onClick={() => setConfirm(personal ? "delete" : "cancel")}
                >
                  {personal ? "Delete" : "Cancel commitment"}
                </button>
              )}
              {p.canManage && (
                <button
                  type="button"
                  className="sc-btn"
                  onClick={() => onEdit(d)}
                >
                  Edit
                </button>
              )}
              {d.meetingUrl && d.status === "ACTIVE" && (
                <a
                  className="sc-btn sc-btn-primary"
                  href={d.meetingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: "none" }}
                >
                  Join meeting
                </a>
              )}
            </div>
          </>
        ) : (
          <>
            {!upcoming && (
              <p className="sc-rem-closed" role="note">
                {UPCOMING_ONLY}
              </p>
            )}
            {!personal && (
              <ReminderEditor
                heading="Organizer reminders"
                audience="Everyone attending"
                offsets={organizerOffsets}
                onChange={(o) => saveReminders("shared", o)}
                target={target}
                sent={sentShared}
                readOnly={!p.canEditShared || !upcoming}
                busy={busy}
              />
            )}
            {p.canEditOwnReminders ? (
              <ReminderEditor
                heading="My reminders"
                audience="Only you"
                offsets={myOffsets}
                onChange={(o) => saveReminders("mine", o)}
                target={target}
                sent={sentMine}
                exclude={personal ? [] : organizerOffsets}
                readOnly={!upcoming}
                addBlockedReason={
                  d.me?.status === "DECLINED"
                    ? "Accept this commitment to add your own reminders."
                    : undefined
                }
                busy={busy}
              />
            ) : (
              upcoming &&
              !p.canEditShared && (
                <p className="sc-rem-empty">
                  Only participants can set their own reminders.
                </p>
              )
            )}
          </>
        )}
      </div>
    </div>
  );
}
