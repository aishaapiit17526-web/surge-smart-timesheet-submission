"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";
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
  /** Called when a link is followed, e.g. to close the mobile drawer */
  onNavigate?: () => void;
}

/** Logo, menu and profile button. Used by the desktop sidebar and the mobile drawer. */
export function SidebarContent({
  nav,
  profile,
  counts,
  onNavigate,
}: SidebarContentProps) {
  const pathname = usePathname();
  const activeId = getActiveNavItemId(pathname, getAllNavItems(nav));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      {/* Only the logo and links scroll on short screens. -m-1 p-1 leaves room
          for the focus ring, which overflow would otherwise cut off. */}
      <div className="-m-1 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-1">
        <SurgeLogo className="ml-3 self-start" />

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
      <span id={labelId} className="text-sub px-3 text-xs font-medium">
        {section.label}
      </span>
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
        <li key={item.id}>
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
  const className = `focus-ring flex h-11 items-center gap-3 rounded-full px-3 text-[15px] no-underline transition-colors ${
    active
      ? "bg-nav-active-bg font-medium text-nav-active-text shadow-nav-active"
      : "text-nav-text hover:bg-nav-hover"
  }`;

  const content = (
    <>
      <span
        className={`flex ${active ? "text-nav-active-icon" : "text-nav-icon"}`}
      >
        <NavIcon name={item.icon} />
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {count !== undefined && count > 0 && <CountBadge count={count} />}
    </>
  );

  if (item.external) {
    return (
      <a href={item.href} className={className}>
        {content}
      </a>
    );
  }

  return (
    <Link
      href={item.href}
      className={className}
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
    <span className="bg-badge-bg text-badge-text inline-flex h-5 min-w-5 flex-none items-center justify-center rounded-full px-1.5 text-xs font-medium">
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">, {count} new</span>
    </span>
  );
}
