import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

/** sessionStorage key: set once the sidebar has been shown open on the dashboard */
export const NAV_INTRO_KEY = "surge-nav-intro-seen";
export const HOVER_OPEN_DELAY = 150;

const INTRO_PATH = "/dashboard";

/**
 * Whether the sidebar still has its one "open on arrival" to give. Remembered
 * in sessionStorage, or only until the next page load where that's blocked.
 */
function createIntro() {
  let showing = false;
  let seen = false;
  const listeners = new Set<() => void>();

  function hasBeenSeen() {
    if (seen) return true;
    try {
      return window.sessionStorage.getItem(NAV_INTRO_KEY) !== null;
    } catch {
      return false;
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** True until the intro has been shown and then ended */
    isAvailable: () => showing || !hasBeenSeen(),
    /** Safe to call twice: the second call finds it already showing */
    start() {
      if (showing || hasBeenSeen()) return;
      showing = true;
      seen = true;
      try {
        window.sessionStorage.setItem(NAV_INTRO_KEY, "1");
      } catch {
        // Storage is blocked: `seen` still covers this page load
      }
    },
    end() {
      if (!showing) return;
      showing = false;
      listeners.forEach((listener) => listener());
    },
  };
}

/** The server can't see sessionStorage, so it assumes a first visit */
const introAvailableOnServer = () => true;

/**
 * Decides whether the desktop sidebar is open. It opens while the pointer is
 * over it (after a short delay), while keyboard focus is inside it, and on the
 * first visit to the dashboard in a browser session. Going to another page or
 * pressing Escape closes it.
 *
 * Spread `sidebarProps` on the sidebar element that `sidebarRef` points to.
 */
export function useSidebarExpanded(
  sidebarRef: RefObject<HTMLElement | null>,
  pathname: string,
) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [intro] = useState(createIntro);
  const introAvailable = useSyncExternalStore(
    intro.subscribe,
    intro.isAvailable,
    introAvailableOnServer,
  );
  const hoverTimer = useRef<number | undefined>(undefined);
  // After Escape, Tab moves through the closed sidebar without reopening it
  const escaped = useRef(false);

  // Close on the way to another page, in the same render as the new page
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setHovered(false);
    setFocused(false);
  }

  const expanded =
    hovered || focused || (introAvailable && pathname === INTRO_PATH);

  useEffect(() => {
    if (pathname === INTRO_PATH) intro.start();
    else intro.end();
    return () => window.clearTimeout(hoverTimer.current);
  }, [intro, pathname]);

  useEffect(() => {
    if (!expanded) return;

    function handleKeyDown(event: KeyboardEvent) {
      // An open pop-up menu uses the first Escape for itself
      if (event.key !== "Escape" || event.defaultPrevented) return;
      escaped.current =
        sidebarRef.current?.contains(document.activeElement) ?? false;
      setHovered(false);
      setFocused(false);
      intro.end();
    }

    function handlePointerDown(event: PointerEvent) {
      if (sidebarRef.current?.contains(event.target as Node)) return;
      setFocused(false);
      intro.end();
    }

    document.addEventListener("keydown", handleKeyDown);
    // Capture, so a page that stops the event can't keep the sidebar open
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [expanded, intro, sidebarRef]);

  return {
    expanded,
    sidebarProps: {
      onPointerEnter(event: ReactPointerEvent) {
        // A tap isn't a hover: it should just follow the link
        if (event.pointerType === "touch") return;
        window.clearTimeout(hoverTimer.current);
        hoverTimer.current = window.setTimeout(
          () => setHovered(true),
          HOVER_OPEN_DELAY,
        );
      },
      onPointerLeave() {
        window.clearTimeout(hoverTimer.current);
        setHovered(false);
      },
      onFocus(event: FocusEvent<HTMLElement>) {
        // Coming from elsewhere on the page. (Null also means the person came
        // back from another window, which changes nothing.)
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          escaped.current = false;
        }
        // :focus-visible, so clicking a link with the mouse doesn't count
        if (!escaped.current && event.target.matches(":focus-visible")) {
          setFocused(true);
        }
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        // Still the active element: only the window lost focus
        if (document.activeElement === event.target) return;
        escaped.current = false;
        setFocused(false);
      },
    },
  };
}
