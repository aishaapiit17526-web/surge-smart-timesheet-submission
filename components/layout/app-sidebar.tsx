"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { NavConfig, NavCounts } from "@/lib/navigation";
import { CloseIcon, MenuIcon } from "./icons";
import type { SidebarProfile } from "./profile-menu";
import { SidebarContent, SurgeLogo } from "./sidebar-content";

interface AppSidebarProps {
  nav: NavConfig;
  profile: SidebarProfile;
  /** Optional numbers for red badges, keyed by nav item id. None are passed yet. */
  counts?: NavCounts;
}

const DESKTOP_QUERY = "(min-width: 900px)";

/**
 * 900px and wider: a glass sidebar fixed to the left.
 * Narrower: a menu button that opens the same sidebar in a drawer. The drawer
 * is a modal <dialog>, so focus stays inside it, Escape closes it, and focus
 * goes back to the menu button afterwards.
 */
export function AppSidebar({ nav, profile, counts }: AppSidebarProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerId = useId();
  const pathname = usePathname();

  // Close the drawer after moving to another page (including Back/Forward)
  useEffect(() => {
    dialogRef.current?.close();
  }, [pathname]);

  // Close it if the window becomes wide enough for the normal sidebar
  useEffect(() => {
    const desktop = window.matchMedia(DESKTOP_QUERY);
    function handleChange(event: MediaQueryListEvent) {
      if (event.matches) dialogRef.current?.close();
    }
    desktop.addEventListener("change", handleChange);
    return () => desktop.removeEventListener("change", handleChange);
  }, []);

  function openDrawer() {
    dialogRef.current?.showModal();
    setDrawerOpen(true);
  }

  function closeDrawer() {
    dialogRef.current?.close();
  }

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="glass desktop:flex sticky top-3 hidden h-[calc(100dvh-1.5rem)] w-[264px] wide:split:w-[76px] wide:split:px-2.5 flex-none flex-col rounded-[26px] px-3.5 pt-[26px] pb-3.5">
        <SidebarContent nav={nav} profile={profile} counts={counts} />
      </aside>

      {/* Narrow screens: logo and menu button (no search or notifications, on purpose) */}
      <div className="desktop:hidden flex items-center justify-between gap-3 py-1 pr-1 pl-3">
        <SurgeLogo />
        <button
          ref={menuButtonRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
          aria-controls={drawerId}
          onClick={openDrawer}
          className="glass lift focus-ring text-ink inline-flex size-11 items-center justify-center rounded-full"
        >
          <MenuIcon />
          <span className="sr-only">Open menu</span>
        </button>
      </div>

      <dialog
        ref={dialogRef}
        id={drawerId}
        aria-label="Menu"
        onClose={() => {
          setDrawerOpen(false);
          menuButtonRef.current?.focus();
        }}
        // A click on the dimmed area outside the panel closes the drawer
        onClick={(event) => {
          if (event.target === event.currentTarget) closeDrawer();
        }}
        className="text-body desktop:hidden m-0 h-full max-h-none w-[min(300px,88vw)] max-w-none bg-transparent p-3 backdrop:bg-black/45"
      >
        <div className="glass flex h-full flex-col gap-2 rounded-[26px] px-3.5 pt-3 pb-3.5">
          <button
            type="button"
            onClick={closeDrawer}
            className="focus-ring text-ink hover:bg-nav-hover inline-flex size-11 flex-none items-center justify-center self-end rounded-full"
          >
            <CloseIcon />
            <span className="sr-only">Close menu</span>
          </button>
          <SidebarContent
            nav={nav}
            profile={profile}
            counts={counts}
            onNavigate={closeDrawer}
          />
        </div>
      </dialog>
    </>
  );
}
