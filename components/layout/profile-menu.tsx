"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { getInitials } from "@/lib/initials";
import { ChevronUpIcon, ProfileIcon, SignOutIcon } from "./icons";

export interface SidebarProfile {
  name: string;
  jobTitle: string;
  email: string;
  /** The person's profile photo, or null to show their initials */
  photoUrl?: string | null;
}

const MENU_ITEM_SELECTOR = '[role="menuitem"]';

const MENU_ITEM_CLASS =
  "focus-ring flex h-11 w-full items-center gap-3 rounded-[12px] px-3 text-left text-[15px] text-nav-text transition-colors hover:bg-nav-hover focus-visible:bg-nav-hover aria-disabled:cursor-progress";

/**
 * Profile button at the bottom of the sidebar. Opens a menu upwards with the
 * person's name and email, then My profile and Sign out.
 *
 * Keyboard: Enter, Space or an arrow key opens it and moves focus into it;
 * arrow keys move between items; Escape closes it and puts focus back on the
 * button. Tab or a click outside also closes it.
 */
export function ProfileMenu({ profile }: { profile: SidebarProfile }) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const headerId = useId();

  // Move focus to the first item when the menu opens
  useEffect(() => {
    if (open) {
      menuRef.current?.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus();
    }
  }, [open]);

  // Close when clicking or tapping anywhere outside the menu
  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      const container = containerRef.current;
      if (!container || container.contains(event.target as Node)) return;
      const focusWasInMenu = container.contains(document.activeElement);
      setOpen(false);
      if (focusWasInMenu) {
        // Once the click has moved focus: if it landed on a link or field,
        // leave it there; if it landed nowhere, put it back on the button.
        window.setTimeout(() => {
          if (document.activeElement === document.body) {
            buttonRef.current?.focus();
          }
        });
      }
    }

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function handleContainerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && open) {
      // preventDefault stops the Escape from also closing the mobile drawer
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  }

  function handleButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!open && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      setOpen(true);
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR),
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    const last = items.length - 1;
    let next: number | null = null;

    if (event.key === "ArrowDown") next = index >= last ? 0 : index + 1;
    if (event.key === "ArrowUp") next = index <= 0 ? last : index - 1;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = last;

    if (next !== null) {
      event.preventDefault();
      items[next]?.focus();
    } else if (event.key === "Tab") {
      // Tab moves on as usual and closes the menu behind it
      setOpen(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await authClient.signOut();
    } finally {
      // A full page load clears any signed-in pages the browser has cached
      window.location.replace("/sign-in");
    }
  }

  return (
    <div
      ref={containerRef}
      className="relative flex-none"
      onKeyDown={handleContainerKeyDown}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Account menu for ${profile.name}`}
        title={profile.name}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={handleButtonKeyDown}
        className="focus-ring bg-profile-bg text-nav-icon collapsed:px-1.5 mt-2 flex w-full items-center gap-2.5 overflow-hidden rounded-[18px] py-2 pr-3 pl-2 text-left"
      >
        {profile.photoUrl ? (
          // Decorative: the name is written next to it
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={profile.photoUrl}
            alt=""
            width={36}
            height={36}
            className="size-9 flex-none rounded-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="bg-avatar-bg text-avatar-text flex size-9 flex-none items-center justify-center rounded-full text-[13px] font-medium"
          >
            {getInitials(profile.name)}
          </span>
        )}
        <span className="collapsed:hidden flex min-w-0 flex-1 flex-col">
          <span className="text-ink truncate text-sm font-medium">
            {profile.name}
          </span>
          <span className="text-sub truncate text-xs">{profile.jobTitle}</span>
        </span>
        <span className="collapsed:hidden flex flex-none">
          <ChevronUpIcon />
        </span>
      </button>

      {open && (
        // Opens upwards and ends just above the profile button.
        // z-50 keeps it above the sidebar links it overlaps. The minimum width
        // lets it reach past the sidebar while that shows only icons.
        <div className="popover-surface desktop:min-w-[236px] absolute right-0 bottom-full left-0 z-50 mb-2 flex flex-col rounded-[18px] p-1.5">
          <div id={headerId} className="flex flex-col gap-0.5 px-3 pt-2 pb-2">
            <span className="text-ink text-sm font-medium wrap-anywhere">
              {profile.name}
            </span>
            <span className="text-sub text-xs wrap-anywhere">
              {profile.email}
            </span>
          </div>

          <div aria-hidden="true" className="bg-row-line mx-1.5 my-1 h-px" />

          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-labelledby={headerId}
            onKeyDown={handleMenuKeyDown}
            className="flex flex-col"
          >
            <Link
              href="/profile"
              role="menuitem"
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className={MENU_ITEM_CLASS}
            >
              <span className="text-nav-icon flex">
                <ProfileIcon />
              </span>
              My profile
            </Link>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={handleSignOut}
              aria-disabled={signingOut || undefined}
              className={MENU_ITEM_CLASS}
            >
              <span className="text-nav-icon flex">
                <SignOutIcon />
              </span>
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
