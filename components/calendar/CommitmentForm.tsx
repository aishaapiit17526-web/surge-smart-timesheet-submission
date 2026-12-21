"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Select } from "@/components/ui/select";
import { conflictHeadline } from "@/lib/calendar/conflicts";
import {
  COMMITMENT_KINDS,
  DEFAULT_KIND,
  KIND_LABEL,
  isTimeSpent,
  type CommitmentKind,
} from "@/lib/calendar/kinds";
import {
  DEFAULT_REMINDER_MINUTES,
  type ReminderTarget,
} from "@/lib/calendar/reminders";
import {
  colomboDayBounds,
  colomboLocalToUtc,
  colomboMinutesOfDay,
  formatShortDateTime,
  formatColomboTime,
  isDateKey,
  type DateKey,
} from "@/lib/calendar/time";
import {
  ApiError,
  CATEGORY_LABEL,
  api,
  type Category,
  type Conflict,
  type Detail,
  type Scopes,
} from "./api";
import { ReminderEditor } from "./ReminderEditor";

interface Person {
  id: string;
  fullName: string;
  jobTitle: string;
  projectRole: string | null;
}

export interface FormSeed {
  category: Category;
  scopeId?: string | null;
  date: DateKey;
  startTime?: string;
  endTime?: string;
  participantIds?: string[];
}

const hhmm = (d: Date) => formatColomboTime(d);
const ERR = (errors: Record<string, string>, k: string) =>
  errors[k] ? (
    <p className="sc-err" id={`err-${k}`}>
      {errors[k]}
    </p>
  ) : null;

export function CommitmentForm({
  scopes,
  seed,
  editing,
  onClose,
  onSaved,
}: {
  scopes: Scopes;
  seed?: FormSeed;
  editing?: Detail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const allowed: Category[] = editing
    ? [editing.category]
    : (["PROJECT", "DEPARTMENT", "COMPANY", "PERSONAL"] as Category[]).filter(
        (c) =>
          c === "PERSONAL"
            ? scopes.create.PERSONAL
            : c === "COMPANY"
              ? scopes.create.COMPANY
              : scopes.create[c].length > 0,
      );
  const [category, setCategory] = useState<Category>(
    editing?.category ??
      (seed && allowed.includes(seed.category) ? seed.category : allowed[0]),
  );
  const scopeOptions =
    category === "PROJECT"
      ? scopes.create.PROJECT
      : category === "DEPARTMENT"
        ? scopes.create.DEPARTMENT
        : [];
  const [scopeId, setScopeId] = useState<string>(
    editing?.scope?.id ?? seed?.scopeId ?? "",
  );
  const [title, setTitle] = useState(editing?.title ?? "");
  const [kind, setKind] = useState<CommitmentKind>(
    editing?.kind ?? DEFAULT_KIND,
  );
  // Personal only. Private until the person says it is work.
  const [countsAsWork, setCountsAsWork] = useState(
    editing?.countsAsWork ?? false,
  );
  const [date, setDate] = useState<DateKey>(
    editing?.localDate ?? seed?.date ?? "",
  );
  const [startTime, setStartTime] = useState(
    editing && !editing.allDay
      ? hhmm(new Date(editing.start))
      : (seed?.startTime ?? "09:00"),
  );
  const [endTime, setEndTime] = useState(
    editing && !editing.allDay
      ? hhmm(new Date(editing.end))
      : (seed?.endTime ?? "10:00"),
  );
  const [allDay, setAllDay] = useState(editing?.allDay ?? false);
  const [reservesWholeDay, setReserves] = useState(
    editing?.reservesWholeDay ?? false,
  );
  const [more, setMore] = useState(
    !!(editing?.description || editing?.location || editing?.meetingUrl),
  );
  const [description, setDescription] = useState(editing?.description ?? "");
  const [location, setLocation] = useState(editing?.location ?? "");
  const [meetingUrl, setMeetingUrl] = useState(editing?.meetingUrl ?? "");
  const [peopleState, setPeopleState] = useState<{
    key: string;
    people: Person[];
  } | null>(null);
  const [wholeGroup, setWholeGroup] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(
    new Set(seed?.participantIds ?? []),
  );
  const [includeMyself, setIncludeMyself] = useState(true);
  const [reminders, setReminders] = useState<number[]>(
    editing ? [] : [DEFAULT_REMINDER_MINUTES],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  // The booking a conflict warning was shown for (date, time, people). When
  // any of those change the warning and its "Book anyway" go away.
  const [warnedFor, setWarnedFor] = useState<string | null>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const organisational = category !== "PERSONAL";
  const effectiveScope =
    category === "COMPANY" ? null : scopeId || scopeOptions[0]?.id || "";
  const peopleKey = `${category}|${effectiveScope}`;
  const people = peopleState?.key === peopleKey ? peopleState.people : null;

  useEffect(() => {
    if (
      editing ||
      !organisational ||
      (category !== "COMPANY" && !effectiveScope)
    )
      return;
    let cancelled = false;
    const qs = new URLSearchParams({
      category,
      ...(effectiveScope ? { scopeId: effectiveScope } : {}),
    });
    api<{ people: Person[] }>(`/people?${qs}`)
      .then((r) => {
        if (cancelled) return;
        setPeopleState({ key: peopleKey, people: r.people });
        // Keep only selections that are still eligible in this scope (fixes C21).
        setSelected(
          (s) =>
            new Set([...s].filter((id) => r.people.some((p) => p.id === id))),
        );
      })
      .catch(
        () => !cancelled && setPeopleState({ key: peopleKey, people: [] }),
      );
    return () => {
      cancelled = true;
    };
  }, [category, effectiveScope, editing, organisational, peopleKey]);

  const meId = scopes.me.id;
  const selfEligible =
    !!people?.some((p) => p.id === meId) || category === "DEPARTMENT";
  const others = (people ?? []).filter((p) => p.id !== meId);
  const attendeeCount =
    (wholeGroup
      ? others.length
      : [...selected].filter((id) => id !== meId).length) +
    (includeMyself && selfEligible ? 1 : 0);

  const bookingKey = JSON.stringify([
    category,
    effectiveScope,
    date,
    allDay,
    allDay ? null : startTime,
    allDay ? null : endTime,
    allDay && reservesWholeDay,
    wholeGroup,
    [...selected].sort(),
    includeMyself,
  ]);
  const warning = warnedFor === bookingKey && conflicts.length > 0;

  const target: ReminderTarget | null = useMemo(() => {
    if (!isDateKey(date)) return null;
    if (allDay)
      return {
        allDay: true,
        start: colomboDayBounds(date).start,
        dateKey: date,
      };
    try {
      return {
        allDay: false,
        start: colomboLocalToUtc(date, startTime),
        dateKey: date,
      };
    } catch {
      return null;
    }
  }, [date, allDay, startTime]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    await save(false);
  }

  /** allowConflicts: true only from "Book anyway"; the server checks it all again. */
  async function save(allowConflicts: boolean) {
    if (saving) return; // no second request while one is in flight
    setSaving(true);
    setErrors({});
    setConflicts([]);
    setWarnedFor(null);
    setMessage("");
    const common = {
      kind,
      ...(category === "PERSONAL" && isTimeSpent(kind) ? { countsAsWork } : {}),
      title,
      date,
      startTime,
      endTime,
      allDay,
      reservesWholeDay: allDay && reservesWholeDay,
      description,
      location,
      meetingUrl,
      ...(allowConflicts ? { allowConflicts: true } : {}),
    };
    try {
      if (editing) {
        await api(`/commitments/${editing.id}`, {
          method: "PATCH",
          json: common,
        });
        onSaved("Commitment updated.");
      } else {
        await api("/commitments", {
          method: "POST",
          json: {
            ...common,
            category,
            projectId: category === "PROJECT" ? effectiveScope : undefined,
            departmentId:
              category === "DEPARTMENT" ? effectiveScope : undefined,
            participantIds: [...selected].filter((id) => id !== meId),
            wholeGroup,
            includeMyself: includeMyself && selfEligible,
            reminderOffsets: reminders,
          },
        });
        onSaved(
          organisational
            ? "Commitment created and participants notified."
            : "Commitment saved.",
        );
      }
    } catch (error) {
      // The form keeps everything the user entered.
      if (error instanceof ApiError) {
        setErrors(error.fieldErrors ?? {});
        setConflicts(error.conflicts ?? []);
        if (error.canOverride && error.conflicts?.length) {
          // A warning, not a failure: offer to change the time or book anyway
          setWarnedFor(bookingKey);
        } else setMessage(error.message);
      } else setMessage("Could not save. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const scopeName = scopeOptions.find((s) => s.id === effectiveScope)?.name;

  return (
    <div
      className="sc-overlay"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        className="sc-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sc-form-title"
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        noValidate
      >
        <div className="sc-dialog-head">
          <h2 id="sc-form-title">
            {editing ? "Edit commitment" : "Create new commitment"}
          </h2>
          <button
            type="button"
            className="sc-icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {warning && (
          <div className="sc-alert sc-warn" role="alert">
            <b>{conflictHeadline(conflicts)}</b>
            <ul>
              {conflicts.map((c, i) => (
                <li key={i}>
                  {c.employeeName}: {formatShortDateTime(new Date(c.start))}–
                  {formatColomboTime(new Date(c.end))}
                  {c.label !== "Busy" ? ` · ${c.label}` : " · Busy"}
                </li>
              ))}
            </ul>
            <div className="sc-warn-actions">
              <button
                type="button"
                className="sc-btn"
                onClick={() => {
                  setConflicts([]);
                  setWarnedFor(null);
                  (allDay ? dateRef : startRef).current?.focus();
                }}
              >
                Change time
              </button>
              <button
                type="button"
                className="sc-btn sc-btn-primary"
                disabled={saving}
                onClick={() => save(true)}
              >
                {saving ? "Booking…" : "Book anyway"}
              </button>
            </div>
          </div>
        )}

        {message && (
          <div className="sc-alert" role="alert">
            {message}
            {conflicts.length > 0 && (
              <ul>
                {conflicts.map((c, i) => (
                  <li key={i}>
                    {c.employeeName}: {c.label},{" "}
                    {formatShortDateTime(new Date(c.start))}–
                    {formatColomboTime(new Date(c.end))}
                  </li>
                ))}
              </ul>
            )}
            {conflicts.length > 0 && organisational && (
              <p className="sc-note" style={{ marginTop: 8 }}>
                Change the time, or remove the people listed, and save again.
              </p>
            )}
          </div>
        )}

        {!editing && allowed.length > 1 && (
          <div
            className="sc-pills"
            role="radiogroup"
            aria-label="Commitment type"
            style={{ marginBottom: 14 }}
          >
            {allowed.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={category === c}
                className="sc-pill"
                onClick={() => {
                  setCategory(c);
                  setScopeId("");
                  setWholeGroup(false);
                }}
              >
                {CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
        )}

        {!editing && scopeOptions.length > 1 && (
          <label className="sc-field">
            <span>{category === "PROJECT" ? "Project" : "Department"}</span>
            <Select
              value={effectiveScope ?? ""}
              onValueChange={(value) => {
                setScopeId(value);
                setWholeGroup(false);
              }}
              options={scopeOptions.map((s) => ({
                value: s.id,
                label: s.name,
              }))}
            />
          </label>
        )}

        <label className="sc-field">
          <span>Title</span>
          <input
            className="sc-input"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={!!errors.title}
            aria-describedby={errors.title ? "err-title" : undefined}
            required
            autoFocus
          />
          {ERR(errors, "title")}
        </label>

        <label className="sc-field">
          <span>Commitment kind</span>
          <Select
            value={kind}
            aria-label="Commitment kind"
            onValueChange={(value) => setKind(value as CommitmentKind)}
            options={COMMITMENT_KINDS.map((k) => ({
              value: k,
              label: KIND_LABEL[k],
            }))}
          />
          {ERR(errors, "kind")}
        </label>

        {category === "PERSONAL" && isTimeSpent(kind) && (
          <div className="sc-field">
            <span id="sc-counts-label">This is</span>
            <div
              className="sc-pills"
              role="radiogroup"
              aria-labelledby="sc-counts-label"
              aria-describedby="sc-counts-note"
            >
              {[
                { work: false, label: "Private" },
                { work: true, label: "Work" },
              ].map(({ work, label }) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={countsAsWork === work}
                  className="sc-pill"
                  onClick={() => setCountsAsWork(work)}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="sc-note" id="sc-counts-note">
              {countsAsWork
                ? "Its hours go on your timesheet when it's over. Only you see the title."
                : "It never goes on your timesheet."}
            </p>
            {ERR(errors, "countsAsWork")}
          </div>
        )}

        <div className="sc-row3">
          <label className="sc-field">
            <span>Date</span>
            <input
              ref={dateRef}
              className="sc-input"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              aria-invalid={!!errors.date}
              required
            />
            {ERR(errors, "date")}
          </label>
          {!allDay && (
            <>
              <label className="sc-field">
                <span>Starts</span>
                <input
                  ref={startRef}
                  className="sc-input"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  aria-invalid={!!errors.startTime}
                  required
                />
                {ERR(errors, "startTime")}
              </label>
              <label className="sc-field">
                <span>Ends</span>
                <input
                  className="sc-input"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  aria-invalid={!!errors.endTime}
                  required
                />
                {ERR(errors, "endTime")}
              </label>
            </>
          )}
        </div>

        <label className="sc-check">
          <input
            type="checkbox"
            checked={allDay}
            onChange={(e) => setAllDay(e.target.checked)}
          />{" "}
          All day
        </label>
        {allDay && (
          <label className="sc-check" style={{ marginLeft: 28 }}>
            <input
              type="checkbox"
              checked={reservesWholeDay}
              onChange={(e) => setReserves(e.target.checked)}
            />
            <span>
              Reserve the whole day{" "}
              <span className="sc-note">
                — when off, this is an informational deadline or announcement
                and does not block time.
              </span>
            </span>
          </label>
        )}

        {!editing && organisational && (
          <div className="sc-field">
            <span>Add to calendars of</span>
            {people === null ? (
              <p className="sc-note">Loading eligible people…</p>
            ) : others.length === 0 && !selfEligible ? (
              <p className="sc-note">Nobody is eligible in this scope.</p>
            ) : (
              <div className="sc-pills" role="group" aria-label="Participants">
                <button
                  type="button"
                  className="sc-pill"
                  aria-pressed={wholeGroup}
                  onClick={() => setWholeGroup(!wholeGroup)}
                >
                  Everyone{" "}
                  {category === "COMPANY"
                    ? "at the company"
                    : `on ${scopeName ?? "this scope"}`}
                </button>
                {!wholeGroup &&
                  others.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="sc-pill"
                      aria-pressed={selected.has(p.id)}
                      title={p.projectRole ?? p.jobTitle}
                      onClick={() =>
                        setSelected((s) => {
                          const n = new Set(s);
                          if (n.has(p.id)) n.delete(p.id);
                          else n.add(p.id);
                          return n;
                        })
                      }
                    >
                      {p.fullName}
                    </button>
                  ))}
              </div>
            )}
            {selfEligible && (
              <label className="sc-check" style={{ marginTop: 10 }}>
                <input
                  type="checkbox"
                  checked={includeMyself}
                  onChange={(e) => setIncludeMyself(e.target.checked)}
                />{" "}
                Include myself
              </label>
            )}
            <p className="sc-note">
              {attendeeCount}{" "}
              {attendeeCount === 1 ? "participant" : "participants"}
              {includeMyself && selfEligible ? ", including you" : ""}. Everyone
              is checked for clashes before saving.
            </p>
            {ERR(errors, "participantIds")}
          </div>
        )}

        {!editing && (
          <ReminderEditor
            heading={organisational ? "Organizer reminders" : "My reminders"}
            audience={organisational ? "Everyone attending" : "Only you"}
            offsets={reminders}
            onChange={setReminders}
            target={target}
          />
        )}
        {ERR(errors, "reminders")}

        {!more ? (
          <button
            type="button"
            className="sc-link"
            onClick={() => setMore(true)}
          >
            Add location, meeting link or notes
          </button>
        ) : (
          <>
            <label className="sc-field">
              <span>Location (optional)</span>
              <input
                className="sc-input"
                value={location}
                maxLength={300}
                onChange={(e) => setLocation(e.target.value)}
              />
              {ERR(errors, "location")}
            </label>
            <label className="sc-field">
              <span>Meeting link (optional)</span>
              <input
                className="sc-input"
                type="url"
                inputMode="url"
                placeholder="https://"
                value={meetingUrl}
                maxLength={1000}
                onChange={(e) => setMeetingUrl(e.target.value)}
                aria-invalid={!!errors.meetingUrl}
              />
              {ERR(errors, "meetingUrl")}
            </label>
            <label className="sc-field">
              <span>Notes (optional)</span>
              <textarea
                className="sc-input"
                rows={3}
                value={description}
                maxLength={4000}
                onChange={(e) => setDescription(e.target.value)}
              />
              {ERR(errors, "description")}
            </label>
          </>
        )}

        {editing && editing.category !== "PERSONAL" && (
          <p className="sc-note" style={{ marginTop: 12 }}>
            Changing the date or time asks every participant to confirm again.
            Text changes keep their responses.
          </p>
        )}

        <div className="sc-footer">
          <button type="button" className="sc-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="sc-btn sc-btn-primary"
            disabled={saving}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function defaultTimes(now: Date) {
  const m = Math.min(
    colomboMinutesOfDay(now) + 60 - (colomboMinutesOfDay(now) % 30),
    22 * 60,
  );
  const f = (x: number) =>
    `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  return { startTime: f(m), endTime: f(m + 60) };
}
