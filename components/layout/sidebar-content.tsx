"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useRef, useState } from "react";
import {
  getActiveNavItemId,
  getAllNavItems,
  type NavConfig,
  type NavCounts,
  type NavItem,
  type NavSection,
} from "@/lib/navigation";
import { NavIcon } from "./icons";
import { ProfileMenu, type SidebarProfile } from "./profile-menu";

interface SidebarContentProps {
  nav: NavConfig;
  profile: SidebarProfile;
  counts?: NavCounts;
  /** False while the desktop sidebar shows only icons. Always true in the drawer. */
  expanded: boolean;
  /** Called when a link is followed, e.g. to close the mobile drawer */
  onNavigate?: () => void;
}

/**
 * Logo, menu and profile button. Used by the desktop sidebar and the mobile drawer.
 *
 * How things look when closed comes from the collapsed: classes, not from
 * `expanded`, so the page can be drawn correctly before React starts. Rows keep
 * the same height in both widths, so nothing moves under the pointer.
 */
export function SidebarContent({
  nav,
  profile,
  counts,
  expanded,
  onNavigate,
}: SidebarContentProps) {
  const pathname = usePathname();
  const activeId = getActiveNavItemId(pathname, getAllNavItems(nav));
  const contentRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<{ label: string; top: number } | null>(
    null,
  );

  /** Points the tooltip at the menu item `target` is in, or hides it */
  function updateTooltip(target: EventTarget) {
    const item = (target as Element).closest<HTMLElement>("[data-nav-label]");
    if (!item || !contentRef.current) {
      setTooltip(null);
      return;
    }
    const box = item.getBoundingClientRect();
    setTooltip({
      label: item.dataset.navLabel ?? "",
      top:
        box.top +
        box.height / 2 -
        contentRef.current.getBoundingClientRect().top,
    });
  }

  return (
    <div
      ref={contentRef}
      onPointerOver={(event) => {
        if (event.pointerType !== "touch") updateTooltip(event.target);
      }}
      onPointerLeave={() => setTooltip(null)}
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) updateTooltip(event.target);
      }}
      onBlur={() => setTooltip(null)}
      className="relative flex min-h-0 flex-1 flex-col gap-6"
    >
      {/* Only the logo and links scroll on short screens. -m-1 p-1 leaves room
          for the focus ring, which overflow would otherwise cut off; on the
          left it reaches the panel's edge, for the current page marker. */}
      <div
        onScroll={() => setTooltip(null)}
        className="collapsed:[scrollbar-width:none] -m-1 -ml-3.5 flex min-h-0 flex-1 flex-col gap-6 overflow-x-hidden overflow-y-auto p-1 pl-3.5"
      >
        <div className="collapsed:ml-0 collapsed:justify-center ml-3 flex h-[30px] flex-none items-center">
          <SurgeLogo className="collapsed:h-auto collapsed:w-[50px] max-w-none flex-none" />
        </div>

        <nav aria-label="Main" className="flex flex-1 flex-col gap-[22px]">
          <NavList
            items={nav.main}
            activeId={activeId}
            counts={counts}
            onNavigate={onNavigate}
          />
          {nav.sections.map((section) => (
            <NavSectionGroup
              key={section.id}
              section={section}
              activeId={activeId}
              counts={counts}
              onNavigate={onNavigate}
            />
          ))}
          <NavList
            items={nav.footer}
            activeId={activeId}
            counts={counts}
            onNavigate={onNavigate}
            className="mt-auto"
          />
        </nav>
      </div>

      {/* Outside the scroll area so its pop-up menu is never clipped */}
      <ProfileMenu profile={profile} />

      {/* Out here for the same reason. Hidden from screen readers, which
          already get the label from the link itself. */}
      {!expanded && tooltip && (
        <span
          aria-hidden="true"
          style={{ top: tooltip.top }}
          className="popover-surface text-ink pointer-events-none absolute left-full ml-6 -translate-y-1/2 rounded-[10px] px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap"
        >
          {tooltip.label}
        </span>
      )}
    </div>
  );
}

/** Black logo in light mode, white logo in dark mode. */
export function SurgeLogo({ className = "" }: { className?: string }) {
  return (
    <>
      <Image
        src="/brand/surge-logo-black.svg"
        alt="Surge"
        width={98}
        height={30}
        className={`h-[30px] w-auto dark:hidden ${className}`}
      />
      <Image
        src="/brand/surge-logo-white.svg"
        alt="Surge"
        width={98}
        height={30}
        className={`hidden h-[30px] w-auto dark:block ${className}`}
      />
    </>
  );
}

/** A labelled group of links, e.g. "People" > Employees for HR */
function NavSectionGroup({
  section,
  activeId,
  counts,
  onNavigate,
}: {
  section: NavSection;
  activeId: string | null;
  counts?: NavCounts;
  onNavigate?: () => void;
}) {
  // useId, because the sidebar is rendered twice (desktop and mobile drawer)
  const labelId = useId();

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      <div className="relative flex h-4 items-center">
        <span
          id={labelId}
          className="text-sub collapsed:sr-only truncate px-3 text-xs font-medium"
        >
          {section.label}
        </span>
        {/* The heading becomes a line when there's only room for icons */}
        <span
          aria-hidden="true"
          className="bg-row-line collapsed:block mx-2 hidden h-px flex-1"
        />
      </div>
      <NavList
        items={section.items}
        activeId={activeId}
        counts={counts}
        onNavigate={onNavigate}
      />
    </div>
  );
}

function NavList({
  items,
  activeId,
  counts,
  onNavigate,
  className = "",
}: {
  items: NavItem[];
  activeId: string | null;
  counts?: NavCounts;
  onNavigate?: () => void;
  className?: string;
}) {
  if (items.length === 0) return null;

  return (
    <ul className={`m-0 flex list-none flex-col gap-1 p-0 ${className}`}>
      {items.map((item) => (
        <li key={item.id} className="relative">
          {/* Current page marker on the sidebar's edge (not in the drawer) */}
          {item.id === activeId && (
            <span
              aria-hidden="true"
              className="bg-brand desktop:block absolute top-1/2 -left-3.5 hidden h-5 w-[3px] -translate-y-1/2 rounded-r-full"
            />
          )}
          <NavLink
            item={item}
            active={item.id === activeId}
            count={counts?.[item.id]}
            onNavigate={onNavigate}
          />
        </li>
      ))}
    </ul>
  );
}

function NavLink({
  item,
  active,
  count,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  count?: number;
  onNavigate?: () => void;
}) {
  const hasCount = count !== undefined && count > 0;
  const className = `focus-ring collapsed:px-[15px] relative flex h-11 items-center gap-3 overflow-hidden rounded-full px-3 text-[15px] no-underline transition-colors ${
    active
      ? "bg-nav-active-bg font-medium text-nav-active-text shadow-nav-active"
      : "text-nav-text hover:bg-nav-hover"
  }`;

  const content = (
    <>
      <span
        className={`relative flex ${active ? "text-nav-active-icon" : "text-nav-icon"}`}
      >
        <NavIcon name={item.icon} />
        {/* Stands in for the number while there's only room for the icon */}
        {hasCount && (
          <span
            aria-hidden="true"
            className="bg-badge-bg collapsed:block absolute -top-1 -right-1 hidden size-2 rounded-full"
          />
        )}
      </span>
      <span className="collapsed:sr-only min-w-0 flex-1 truncate">
        {item.label}
      </span>
      {hasCount && <CountBadge count={count} />}
    </>
  );

  if (item.external) {
    return (
      <a href={item.href} className={className} data-nav-label={item.label}>
        {content}
      </a>
    );
  }

  return (
    <Link
      href={item.href}
      className={className}
      data-nav-label={item.label}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
    >
      {content}
    </Link>
  );
}

/** Red pill with a number, e.g. timesheets waiting for approval. */
function CountBadge({ count }: { count: number }) {
  const shown = count > 99 ? "99+" : String(count);

  return (
    <span className="bg-badge-bg text-badge-text collapsed:sr-only inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-full px-1.5 text-xs font-medium">
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">, {count} new</span>
    </span>
  );
}
