"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Select } from "@/components/ui/select";
import { showToast } from "@/components/ui/toast";
import { commitmentCountLine } from "@/lib/calendar/heading";
import { showAddButton, type ActorContext } from "@/lib/calendar/permissions";
import {
  colomboDateKey,
  formatLongDate,
  isDateKey,
  monthGridKeys,
  shiftPeriod,
  weekdayIndex,
  workWeekKeys,
  type DateKey,
} from "@/lib/calendar/time";
import {
  CATEGORY_LABEL,
  FILTERS,
  api,
  type Detail,
  type Filter,
  type Item,
  type NonWorkingDate,
  type Scopes,
  type ViewMode,
} from "./api";
import { MonthGrid, TeamGrid, TimeGrid, type TeamRow } from "./CalendarViews";
import { CommitmentDetails } from "./CommitmentDetails";
import { CommitmentForm, defaultTimes, type FormSeed } from "./CommitmentForm";
import { NotificationBell } from "./Notifications";
import "./calendar.css";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
// The single-day view is labelled "Today": choosing it always opens today's
// date (also when already in that view), so no separate Today button is needed.
// Known edge case: after moving to another date with the arrows or the date
// picker, the tab still reads "Today" while showing that other date.
const MODES: { value: ViewMode; label: string }[] = [
  { value: "day", label: "Today" },
  { value: "workweek", label: "Work week" },
  { value: "month", label: "Month" },
];

function rangeOf(mode: ViewMode, date: DateKey): DateKey[] {
  if (mode === "day") return [date];
  if (mode === "workweek") return workWeekKeys(date);
  return monthGridKeys(date);
}

function rangeLabel(mode: ViewMode, date: DateKey) {
  const [y, m, d] = date.split("-").map(Number);
  if (mode === "month") return `${MONTHS[m - 1]} ${y}`;
  if (mode === "day")
    return `${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][weekdayIndex(date)]} ${d} ${SHORT[m - 1]} ${y}`;
  const [a, , , , b] = workWeekKeys(date);
  const [, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return am === bm
    ? `${ad} – ${bd} ${SHORT[bm - 1]} ${by}`
    : `${ad} ${SHORT[am - 1]} – ${bd} ${SHORT[bm - 1]} ${by}`;
}

function DatePicker({
  value,
  mode,
  today,
  onPick,
}: {
  value: DateKey;
  mode: ViewMode;
  today: DateKey;
  onPick: (d: DateKey) => void;
}) {
  const [cursor, setCursor] = useState(value);
  const keys = monthGridKeys(cursor);
  const [y, m] = cursor.split("-").map(Number);
  const week = new Set(mode === "workweek" ? workWeekKeys(value) : [value]);
  return (
    <div className="sc-pop" role="dialog" aria-label="Choose a date">
      <div className="sc-pop-head">
        <button
          type="button"
          className="sc-icon-btn"
          aria-label="Previous month"
          onClick={() => setCursor(shiftPeriod(cursor, "month", -1))}
        >
          ‹
        </button>
        <span>
          {MONTHS[m - 1]} {y}
        </span>
        <button
          type="button"
          className="sc-icon-btn"
          aria-label="Next month"
          onClick={() => setCursor(shiftPeriod(cursor, "month", 1))}
        >
          ›
        </button>
      </div>
      <div className="sc-mini">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
          <span key={d}>{d}</span>
        ))}
        {keys.map((k) => (
          <button
            key={k}
            type="button"
            data-out={!k.startsWith(cursor.slice(0, 7))}
            data-inrange={week.has(k)}
            data-selected={k === value}
            data-today={k === today}
            aria-label={formatLongDate(k)}
            aria-pressed={k === value}
            onClick={() => onPick(k)}
          >
            {Number(k.slice(8))}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Reads the view state from the URL (deep links from notifications included). */
function readUrl() {
  const q = new URLSearchParams(window.location.search);
  const now = new Date();
  const m = q.get("mode");
  const d = q.get("date");
  const f = q.get("filter");
  const v = q.get("view");
  const c = q.get("commitment");
  return {
    now,
    mode: (m === "day" || m === "month" ? m : "workweek") as ViewMode,
    date: d && isDateKey(d) ? d : colomboDateKey(now),
    filter: (FILTERS.some((x) => x.value === f) ? f : "ALL") as Filter,
    view:
      v &&
      /^(me|organisation|(project|department|employee):[\w-]{1,64})$/.test(v)
        ? v
        : "me",
    commitment: c && /^[\w-]{1,64}$/.test(c) ? c : null,
  };
}

const noopSubscribe = () => () => {};

/** Client-only: nothing time- or URL-dependent runs during server prerender. */
export function CalendarApp() {
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  if (!mounted)
    return (
      <div className="sc">
        <p className="sc-note" aria-busy="true">
          Loading calendar…
        </p>
      </div>
    );
  return <CalendarScreen />;
}

function CalendarScreen() {
  const [initial] = useState(readUrl);
  const [scopes, setScopes] = useState<Scopes | null>(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState<ViewMode>(initial.mode);
  const [date, setDate] = useState<DateKey>(initial.date);
  const [filter, setFilter] = useState<Filter>(initial.filter);
  const [view, setView] = useState(initial.view);
  const [employeeName, setEmployeeName] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [nonWorkingDays, setNonWorkingDays] = useState<NonWorkingDate[]>([]);
  const [team, setTeam] = useState<{
    rows: TeamRow[];
    items: Record<string, Item[]>;
  } | null>(null);
  const [todayCount, setTodayCount] = useState<number | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [now, setNow] = useState<Date>(initial.now);
  const [picker, setPicker] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(initial.commitment);
  const [form, setForm] = useState<{
    seed?: FormSeed;
    editing?: Detail;
  } | null>(null);
  // Stays until the person changes the view, filter or date
  const [calendarError, setCalendarError] = useState("");
  const [bellKey, setBellKey] = useState(0);
  const today = colomboDateKey(now);

  useEffect(() => {
    api<Scopes>("/scopes")
      .then(setScopes)
      .catch((e) => setLoadError(e.message ?? "Calendar could not be loaded."));
    const tick = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(tick);
  }, []);

  // Keep the URL in step (changing scope keeps the selected date and mode).
  useEffect(() => {
    const q = new URLSearchParams({ mode, date, filter, view });
    if (detailId) q.set("commitment", detailId);
    window.history.replaceState(null, "", `${window.location.pathname}?${q}`);
  }, [mode, date, filter, view, detailId]);

  const days = useMemo(() => rangeOf(mode, date), [mode, date]);
  const requestKey = `${view}|${days[0]}|${days[days.length - 1]}|${reloadTick}`;
  const loading = loadedKey !== requestKey;

  const load = useCallback(async () => {
    if (!scopes) return;
    const from = days[0];
    const to = days[days.length - 1];
    try {
      const r = await api<{
        kind: string;
        items?: Item[];
        rows?: TeamRow[];
        nonWorkingDays?: NonWorkingDate[];
        [k: string]: unknown;
      }>(`/commitments?from=${from}&to=${to}&view=${encodeURIComponent(view)}`);
      setNonWorkingDays(r.nonWorkingDays ?? []);
      if (r.kind === "me") {
        setItems(r.items ?? []);
        setTeam(null);
      } else {
        const t = r as unknown as {
          rows: TeamRow[];
          items: Record<string, Item[]>;
        };
        setTeam(t);
        setItems([]);
        if (view.startsWith("employee:"))
          setEmployeeName(t.rows[0]?.fullName ?? "");
      }
      // Heading count: today's active commitments (declined and cancelled excluded).
      const t = await api<{ items: Item[] }>(
        `/commitments?from=${today}&to=${today}&view=me`,
      );
      setTodayCount(t.items.filter((i) => i.myStatus !== "DECLINED").length);
    } catch (e) {
      setCalendarError(
        e instanceof Error ? e.message : "Could not load the calendar.",
      );
      if (view !== "me") setView("me");
    } finally {
      setLoadedKey(requestKey);
    }
  }, [scopes, days, view, today, requestKey]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  const visible = useCallback(
    (list: Item[]) =>
      list.filter((i) =>
        filter === "ALL"
          ? true
          : i.busy
            ? filter === "PERSONAL"
            : i.category === filter,
      ),
    [filter],
  );

  if (loadError)
    return (
      <div className="sc">
        <div className="sc-panel sc-empty" role="alert">
          {loadError}
        </div>
      </div>
    );
  if (!scopes)
    return (
      <div className="sc">
        <p className="sc-note" aria-busy="true">
          Loading calendar…
        </p>
      </div>
    );

  const [kind, viewId] = view.split(":");
  const actorLike: ActorContext = {
    employeeId: scopes.me.id,
    departmentId: "",
    isActive: true,
    managedProjectIds: scopes.create.PROJECT.map((p) => p.id),
    headedDepartmentId: scopes.create.DEPARTMENT[0]?.id ?? null,
    headedDeptProjectIds: [],
    memberProjectIds: [],
    hasCompanyAuthority: scopes.create.COMPANY,
  };
  // Frontend visibility only; the server validates the same rules.
  const canAdd = showAddButton(actorLike, filter, {
    kind: kind as "me",
    id: viewId,
  });
  const viewLabel = scopes.viewing.find(
    (v) => (v.id ? `${v.kind}:${v.id}` : v.kind) === view,
  )?.label;

  const openNew = (seed?: Partial<FormSeed>) => {
    if (filter === "ALL") return;
    setForm({
      seed: {
        category: filter,
        scopeId: kind === "project" || kind === "department" ? viewId : null,
        date: mode === "month" && !seed?.date ? date : (seed?.date ?? date),
        ...defaultTimes(now),
        ...seed,
      },
    });
  };

  const changed = (message: string) => {
    showToast({ text: message });
    setBellKey((k) => k + 1);
    setReloadTick((t) => t + 1);
  };

  /** The person changes the view, filter or date, so an error can go */
  const change = (update: () => void) => {
    setCalendarError("");
    update();
  };

  const countLine = commitmentCountLine(
    todayCount ?? 0,
    scopes.me.fullName,
    true,
  );
  const cut = countLine.lastIndexOf(", ");
  const heading =
    kind === "me" ? (
      <>
        <b>{countLine.slice(0, cut + 1)}</b>{" "}
        <span>{countLine.slice(cut + 2)}</span>
      </>
    ) : kind === "employee" ? (
      <>
        <b>{employeeName || "Employee"},</b> <span>individual calendar.</span>
      </>
    ) : (
      <>
        <b>{viewLabel ?? "Team"},</b> <span>person by person.</span>
      </>
    );

  const teamItems = team
    ? Object.fromEntries(
        Object.entries(team.items).map(([k, v]) => [k, visible(v)]),
      )
    : {};
  const mergedTeam = team
    ? team.rows.flatMap((r) =>
        (teamItems[r.id] ?? []).map((i) => ({
          ...i,
          personName: r.fullName,
          title: `${r.fullName.split(" ")[0]}: ${i.title}`,
        })),
      )
    : [];

  return (
    <div className="sc">
      <header className="sc-head">
        <div>
          <p className="sc-eyebrow">{formatLongDate(today)}</p>
          <h1 className="sc-title" aria-live="polite">
            {todayCount === null && kind === "me" ? " " : heading}
          </h1>
        </div>
        <div className="sc-actions">
          <NotificationBell
            onOpenCommitment={setDetailId}
            refreshKey={bellKey}
          />
          {canAdd && filter !== "ALL" && (
            <button
              type="button"
              className="sc-btn sc-btn-primary"
              onClick={() => openNew()}
            >
              + New {CATEGORY_LABEL[filter].toLowerCase()} commitment
            </button>
          )}
        </div>
      </header>

      <div className="sc-toolbar">
        <div className="sc-nav">
          <button
            type="button"
            className="sc-icon-btn"
            aria-label="Previous period"
            onClick={() =>
              change(() => setDate(shiftPeriod(date, mode, -1)))
            }
          >
            ‹
          </button>
          <button
            type="button"
            className="sc-range"
            aria-expanded={picker}
            aria-haspopup="dialog"
            onClick={() => setPicker(!picker)}
          >
            {rangeLabel(mode, date)} ▾
          </button>
          <button
            type="button"
            className="sc-icon-btn"
            aria-label="Next period"
            onClick={() => change(() => setDate(shiftPeriod(date, mode, 1)))}
          >
            ›
          </button>
          <span className="sc-divider" />
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              className="sc-seg"
              aria-pressed={mode === m.value}
              onClick={() => {
                change(() => setMode(m.value));
                if (m.value === "day") setDate(today);
              }}
            >
              {m.label}
            </button>
          ))}
          {picker && (
            <DatePicker
              value={date}
              mode={mode}
              today={today}
              onPick={(d) => {
                change(() => setDate(d));
                setPicker(false);
              }}
            />
          )}
        </div>
        {(scopes.viewing.length > 1 || kind === "employee") && (
          <label className="max-[480px]:w-full">
            <span className="sc-sr">Viewing</span>
            <Select
              shape="pill"
              value={view}
              onValueChange={(v) => change(() => setView(v))}
              options={[
                ...scopes.viewing.map((v) => ({
                  value: v.id ? `${v.kind}:${v.id}` : v.kind,
                  label: v.label,
                })),
                ...(kind === "employee"
                  ? [{ value: view, label: employeeName || "Employee" }]
                  : []),
              ]}
              className="w-60 max-[480px]:w-full"
            />
          </label>
        )}
      </div>

      <div className="sc-chips" role="group" aria-label="Commitment category">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            className="sc-chip"
            data-cat={f.value === "ALL" ? undefined : f.value}
            aria-pressed={filter === f.value}
            onClick={() => change(() => setFilter(f.value))}
          >
            {filter === f.value ? "✓ " : ""}
            {f.value === "PERSONAL" && kind !== "me"
              ? "Personal, shown as Busy"
              : f.label}
          </button>
        ))}
      </div>

      {calendarError && (
        <p className="sc-alert" role="alert">
          {calendarError}
        </p>
      )}

      <main aria-busy={loading}>
        {team ? (
          mode === "month" ? (
            <MonthGrid
              date={date}
              items={mergedTeam}
              today={today}
              nonWorkingDays={nonWorkingDays}
              onOpen={(i) => i.id && setDetailId(i.id)}
              onPickDay={(d) => {
                change(() => setDate(d));
                setMode("day");
              }}
            />
          ) : (
            <TeamGrid
              days={days}
              rows={team.rows}
              items={teamItems}
              today={today}
              onOpen={(i) => i.id && setDetailId(i.id)}
              onPerson={(r) => {
                setEmployeeName(r.fullName);
                change(() => setView(`employee:${r.id}`));
              }}
              onAdd={
                canAdd && filter !== "PERSONAL"
                  ? (r, d) => openNew({ date: d, participantIds: [r.id] })
                  : undefined
              }
            />
          )
        ) : mode === "month" ? (
          <MonthGrid
            date={date}
            items={visible(items)}
            today={today}
            nonWorkingDays={nonWorkingDays}
            onOpen={(i) => i.id && setDetailId(i.id)}
            onPickDay={(d) => {
              change(() => setDate(d));
              setMode("day");
            }}
          />
        ) : (
          <TimeGrid
            days={days}
            items={visible(items)}
            today={today}
            now={now}
            nonWorkingDays={nonWorkingDays}
            onOpen={(i) => i.id && setDetailId(i.id)}
          />
        )}
        {!loading && !team && visible(items).length === 0 && (
          <p className="sc-note" style={{ marginTop: 12 }}>
            No{" "}
            {filter === "ALL"
              ? ""
              : `${FILTERS.find((f) => f.value === filter)?.label.toLowerCase()} `}
            in this period.
          </p>
        )}
      </main>

      {detailId && (
        <CommitmentDetails
          id={detailId}
          onClose={() => setDetailId(null)}
          onChanged={changed}
          onEdit={(d) => {
            setDetailId(null);
            setForm({ editing: d });
          }}
        />
      )}
      {form && (
        <CommitmentForm
          scopes={scopes}
          seed={form.seed}
          editing={form.editing}
          onClose={() => setForm(null)}
          onSaved={(m) => {
            setForm(null);
            changed(m);
          }}
        />
      )}
    </div>
  );
}
