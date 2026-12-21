"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { NavConfig, NavCounts } from "@/lib/navigation";
import { CloseIcon, MenuIcon } from "./icons";
import type { SidebarProfile } from "./profile-menu";
import { SidebarContent, SurgeLogo } from "./sidebar-content";
import { NAV_INTRO_KEY, useSidebarExpanded } from "./use-sidebar-expanded";

interface AppSidebarProps {
  nav: NavConfig;
  profile: SidebarProfile;
  /** Optional numbers for red badges, keyed by nav item id. None are passed yet. */
  counts?: NavCounts;
}

const DESKTOP_QUERY = "(min-width: 900px)";

/**
 * Runs while the page's HTML is being read, before anything is drawn. The
 * server always sends the dashboard with the sidebar open; this closes it when
 * the person has already seen that, so a reload doesn't flash it open.
 */
const CLOSE_IF_INTRO_SEEN = `try{if(sessionStorage.getItem("${NAV_INTRO_KEY}")!==null)document.currentScript.parentElement.dataset.sidebar="collapsed"}catch(e){}`;

/**
 * 900px and wider: a glass sidebar on the left. It rests as a strip of icons
 * and opens on hover or keyboard focus, pushing the page aside.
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
  const sidebarRef = useRef<HTMLElement>(null);
  const { expanded, sidebarProps } = useSidebarExpanded(sidebarRef, pathname);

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
      {/* Desktop sidebar. data-sidebar drives the collapsed: classes inside it.
          z-30 keeps the tooltips and profile menu above the page. */}
      <aside
        ref={sidebarRef}
        data-sidebar={expanded ? "expanded" : "collapsed"}
        // The script below may change data-sidebar before React starts
        suppressHydrationWarning
        {...sidebarProps}
        className="glass nav-glow desktop:flex sticky top-3 z-30 hidden h-[calc(100dvh-1.5rem)] w-[264px] flex-none flex-col rounded-[26px] px-3.5 pt-[26px] pb-3.5 transition-[width] duration-[180ms] ease-[cubic-bezier(.2,0,0,1)] data-[sidebar=collapsed]:w-[76px] motion-reduce:transition-none"
      >
        {/* Only the server's copy runs; React warns about scripts it creates */}
        <script
          type={
            typeof window === "undefined" ? "text/javascript" : "text/plain"
          }
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: CLOSE_IF_INTRO_SEEN }}
        />
        <SidebarContent
          nav={nav}
          profile={profile}
          counts={counts}
          expanded={expanded}
        />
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
            expanded
            onNavigate={closeDrawer}
          />
        </div>
      </dialog>
    </>
  );
}
