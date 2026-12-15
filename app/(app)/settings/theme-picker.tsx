"use client";

import { useTheme } from "next-themes";
import { useSyncExternalStore } from "react";

const OPTIONS = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System", hint: "Matches your device" },
] as const;

// false while rendering on the server, true in the browser
const subscribe = () => () => {};
function useIsClient() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/** Light / Dark / System. The choice is saved in this browser by next-themes. */
export function ThemePicker() {
  const { theme, setTheme } = useTheme();
  // The saved theme is only known in the browser, so nothing is ticked until then
  const isClient = useIsClient();

  return (
    <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
      <legend className="sr-only">Theme</legend>
      <div className="flex flex-wrap gap-2">
        {OPTIONS.map((option) => (
          <label
            key={option.value}
            className="bg-chip text-nav-text has-checked:bg-nav-active-bg has-checked:text-nav-active-text has-checked:shadow-nav-active flex min-h-11 min-w-[120px] cursor-pointer items-center gap-3 rounded-[14px] px-4 py-2 text-[15px] transition-colors has-checked:font-medium"
          >
            <input
              type="radio"
              name="theme"
              value={option.value}
              checked={isClient && theme === option.value}
              onChange={() => setTheme(option.value)}
              className="accent-brand size-4 flex-none"
            />
            <span className="flex flex-col">
              {option.label}
              {"hint" in option && (
                <span className="text-sub text-xs font-normal">
                  {option.hint}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
