"use client";

import { useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { showToast } from "./toast";

/**
 * Shows a toast for a value in the address, e.g. ?added=<id> after a
 * redirect, then takes that value out. So a refresh, or coming back to the
 * page, doesn't show it again. The page decides on the server what the value
 * means, and only renders this for a good one.
 */
export function ToastFromUrl({ name, text }: { name: string; text: string }) {
  // The same page can get a new value while it is still there
  const value = useSearchParams().get(name);

  useEffect(() => {
    // Not straight away: when the page has just loaded, the Next.js router
    // only starts to follow changes to the address after this effect
    const timer = setTimeout(() => {
      const url = new URL(window.location.href);
      if (!url.searchParams.has(name)) return;
      showToast({ text });
      url.searchParams.delete(name);
      window.history.replaceState(null, "", url);
    });
    return () => clearTimeout(timer);
  }, [name, text, value]);

  return null;
}
