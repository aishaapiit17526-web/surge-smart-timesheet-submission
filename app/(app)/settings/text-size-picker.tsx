"use client";

import { useSyncExternalStore } from "react";
import {
  TEXT_SIZES,
  TEXT_SIZE_KEY,
  isTextSize,
  type TextSize,
} from "@/lib/text-size";

// The size on <html> (set before the page paints), read in the browser only
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function currentSize(): TextSize {
  const value = document.documentElement.dataset.textSize;
  return isTextSize(value) ? value : "default";
}

function applySize(size: TextSize) {
  if (size === "default") delete document.documentElement.dataset.textSize;
  else document.documentElement.dataset.textSize = size;
  try {
    if (size === "default") localStorage.removeItem(TEXT_SIZE_KEY);
    else localStorage.setItem(TEXT_SIZE_KEY, size);
  } catch {
    // Storage blocked: the size still applies until the page is reloaded
  }
  listeners.forEach((listener) => listener());
}

/** Default / Large / Larger, for the whole app. Kept in this browser. */
export function TextSizePicker() {
  // null on the server: nothing is ticked until the browser knows the size
  const size = useSyncExternalStore<TextSize | null>(
    subscribe,
    currentSize,
    () => null,
  );

  return (
    <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
      <legend className="sr-only">Text size</legend>
      <div className="flex flex-wrap gap-2">
        {TEXT_SIZES.map((option) => (
          <label
            key={option.value}
            className="bg-chip text-nav-text has-checked:bg-nav-active-bg has-checked:text-nav-active-text has-checked:shadow-nav-active flex min-h-11 min-w-[120px] cursor-pointer items-center gap-3 rounded-[14px] px-4 py-2 text-[15px] transition-colors has-checked:font-medium"
          >
            <input
              type="radio"
              name="text-size"
              value={option.value}
              checked={size === option.value}
              onChange={() => applySize(option.value)}
              className="accent-brand size-4 flex-none"
            />
            <span className="flex flex-col">
              {option.label}
              <span className="text-sub text-xs font-normal">{option.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
