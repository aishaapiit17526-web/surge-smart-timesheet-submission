"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { ChevronDownIcon } from "@/components/layout/icons";

/*
 * "Add to calendars of": a dropdown with a checkbox for everyone and one for
 * each person. The closed box looks like <Select> (components/ui/select.tsx),
 * which can only pick one value.
 *
 * The open list stays inside the form, right after the box, so Tab goes from
 * one to the other. It is placed on the screen (position: fixed), so the
 * form, which scrolls, can't cut it off.
 */

export interface PickerPerson {
  id: string;
  fullName: string;
  jobTitle: string;
  projectRole: string | null;
}

/** Space between the box and the list, and between the list and the screen */
const GAP = 6;
const EDGE = 12;
/** 20rem */
const MAX_HEIGHT = 320;

const ROW_CLASS =
  "flex h-[42px] shrink-0 cursor-pointer items-center gap-2.5 rounded-[14px] px-3";
const CHECKBOX_CLASS = "accent-brand size-[18px] flex-none cursor-pointer";

export function PeoplePicker({
  labelId,
  everyoneLabel,
  people,
  everyone,
  selected,
  onChange,
}: {
  /** id of the text above the box */
  labelId: string;
  /** e.g. "Everyone on EduTrack" */
  everyoneLabel: string;
  people: readonly PickerPerson[];
  /** Everyone is ticked, whatever `selected` holds */
  everyone: boolean;
  selected: ReadonlySet<string>;
  /** With everyone ticked, the set is empty */
  onChange: (everyone: boolean, selected: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const valueId = useId();
  const listId = useId();

  const isTicked = (id: string) => everyone || selected.has(id);
  const names = people.filter((p) => isTicked(p.id)).map((p) => p.fullName);
  const text = everyone
    ? everyoneLabel
    : names.slice(0, 2).join(", ") +
      (names.length > 2 ? ` +${names.length - 2}` : "");

  function toggle(id: string) {
    const next = new Set(everyone ? people.map((p) => p.id) : selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const all = people.every((p) => next.has(p.id));
    onChange(all, all ? new Set() : next);
  }

  // On every render, because ticking someone can move the box (a warning
  // above it goes away)
  useLayoutEffect(() => {
    if (open) placeList(boxRef.current, listRef.current);
  });

  useEffect(() => {
    if (!open) return;

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      setOpen(false);
      // A click on the dimmed page closes only the list, not the form too
      if (!rootRef.current?.closest("form")?.contains(target))
        event.stopPropagation();
    };
    const onResize = () => placeList(boxRef.current, listRef.current);
    const onScroll = (event: Event) => {
      const box = boxRef.current;
      const list = listRef.current;
      if (!box || !list || list.contains(event.target as Node)) return;
      const form = box.closest("form")?.getBoundingClientRect();
      const { top, bottom } = box.getBoundingClientRect();
      if (form && (bottom < form.top || top > form.bottom)) {
        // The box is out of sight, so the list has nothing to hang from
        if (list.contains(document.activeElement))
          box.focus({ preventScroll: true });
        setOpen(false);
      } else placeList(box, list);
    };

    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  // No related target: a click on plain text, or another window. The list
  // stays open for those; clicks outside are handled above.
  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (next && !event.currentTarget.contains(next)) setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    // Close the list, not the form or the sidebar
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    boxRef.current?.focus();
  }

  return (
    <div
      ref={rootRef}
      className="min-w-0"
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={boxRef}
        type="button"
        aria-labelledby={`${labelId} ${valueId}`}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={(event) => {
          // Safari doesn't focus a clicked button; Escape needs it
          event.currentTarget.focus();
          setOpen(!open);
        }}
        className={`focus-ring bg-field-bg text-body flex h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[12px] border px-3.5 text-left text-sm ${
          open ? "border-focus" : "border-field-border"
        }`}
      >
        <span
          id={valueId}
          className={`min-w-0 flex-1 truncate ${text ? "" : "text-sub"}`}
        >
          {text || "Choose people"}
        </span>
        <span className={`text-sub flex flex-none ${open ? "rotate-180" : ""}`}>
          <ChevronDownIcon />
        </span>
      </button>

      {open && (
        <div
          ref={listRef}
          id={listId}
          role="group"
          aria-labelledby={labelId}
          tabIndex={-1}
          onKeyDown={(event) => {
            // Enter in a checkbox would submit the form
            if (event.key === "Enter") event.preventDefault();
          }}
          className="popover-surface text-body fixed z-100 flex overflow-hidden rounded-[20px] text-sm outline-none"
        >
          {/* Scrolls inside, so the scrollbar stays within the round corners */}
          <div className="flex min-w-0 flex-1 [scrollbar-width:thin] flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5">
            <div className="border-row-line mb-1 flex-none border-b pb-1.5">
              <label
                className={`${ROW_CLASS} font-semibold ${everyone ? "bg-chip" : ""}`}
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={everyone}
                  ref={(box) => {
                    if (box) box.indeterminate = !everyone && names.length > 0;
                  }}
                  onChange={(event) =>
                    onChange(event.target.checked, new Set())
                  }
                />
                <span className="min-w-0 truncate">{everyoneLabel}</span>
              </label>
            </div>
            {people.map((p) => (
              <label
                key={p.id}
                title={p.projectRole ?? p.jobTitle}
                className={`${ROW_CLASS} ${isTicked(p.id) ? "bg-chip" : ""}`}
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={isTicked(p.id)}
                  onChange={() => toggle(p.id)}
                />
                <span className="min-w-0 truncate">{p.fullName}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Puts the list under the box, or above it when there is no room below */
function placeList(box: HTMLElement | null, list: HTMLElement | null) {
  if (!box || !list) return;
  const rect = box.getBoundingClientRect();
  // With a larger text size the page is zoomed (app/globals.css): the box is
  // measured in screen pixels, but the list is placed in zoomed ones
  const zoom = rect.width / box.offsetWidth || 1;
  const screen = window.innerHeight / zoom;
  const top = rect.top / zoom;
  const bottom = rect.bottom / zoom;

  const rows = list.firstElementChild?.scrollHeight ?? 0;
  const borders = list.offsetHeight - list.clientHeight;
  const wanted = Math.min(rows + borders, MAX_HEIGHT);
  const below = screen - bottom - GAP - EDGE;
  const above = top - GAP - EDGE;
  const up = below < wanted && above > below;

  list.style.left = `${rect.left / zoom}px`;
  list.style.width = `${box.offsetWidth}px`;
  list.style.maxHeight = `${Math.max(0, Math.min(MAX_HEIGHT, up ? above : below))}px`;
  list.style.top = up ? "auto" : `${bottom + GAP}px`;
  list.style.bottom = up ? `${screen - top + GAP}px` : "auto";
}
