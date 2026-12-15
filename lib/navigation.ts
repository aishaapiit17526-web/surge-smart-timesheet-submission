import type { SystemRole } from "@/generated/prisma/enums";

/*
 * Sidebar menu config. Plain data only (no React), so it can be unit-tested
 * and passed from the server layout to the client sidebar.
 *
 * Role sections (Department Head, HR, IT) are still being decided. To add
 * one later, add items with a `roles` list here; the sidebar components
 * don't need to change.
 */

export type NavIconName =
  | "dashboard"
  | "timesheet"
  | "projects"
  | "insights"
  | "calendar"
  | "settings"
  | "help";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: NavIconName;
  /** Roles that can see this item. Missing or empty means everyone. */
  roles?: readonly SystemRole[];
  /** Leaves the app (for example a mailto: link), so it is never "current". */
  external?: boolean;
}

export interface NavConfig {
  /** Main menu at the top of the sidebar */
  main: NavItem[];
  /** Items pinned to the bottom, above the profile button */
  footer: NavItem[];
}

/** Item id -> number shown in a red badge. No counts are passed yet. */
export type NavCounts = Partial<Record<string, number>>;

export function buildNavConfig(
  itSupportEmail: string = process.env.NEXT_PUBLIC_IT_SUPPORT_EMAIL ?? "",
): NavConfig {
  const email = itSupportEmail.trim();

  return {
    main: [
      {
        id: "dashboard",
        label: "Dashboard",
        href: "/dashboard",
        icon: "dashboard",
      },
      {
        id: "timesheet",
        label: "My timesheet",
        href: "/timesheet",
        icon: "timesheet",
      },
      {
        id: "projects",
        label: "My projects",
        href: "/projects",
        icon: "projects",
      },
      {
        id: "insights",
        label: "Insights",
        href: "/insights",
        icon: "insights",
      },
      {
        id: "calendar",
        label: "Calendar",
        href: "/calendar",
        icon: "calendar",
      },
    ],
    footer: [
      {
        id: "settings",
        label: "Settings",
        href: "/settings",
        icon: "settings",
      },
      // Hidden until NEXT_PUBLIC_IT_SUPPORT_EMAIL is set, so it never opens an empty email
      ...(email
        ? [
            {
              id: "help",
              label: "Get help",
              href: `mailto:${email}`,
              icon: "help",
              external: true,
            } satisfies NavItem,
          ]
        : []),
    ],
  };
}

function isVisibleTo(item: NavItem, role: SystemRole): boolean {
  return !item.roles || item.roles.length === 0 || item.roles.includes(role);
}

/** The menu a person with this role sees, in display order. */
export function getNavItems(
  role: SystemRole,
  config: NavConfig = buildNavConfig(),
): NavConfig {
  return {
    main: config.main.filter((item) => isVisibleTo(item, role)),
    footer: config.footer.filter((item) => isVisibleTo(item, role)),
  };
}

/** True when `pathname` is the item's page or one of its sub-pages. */
export function isNavItemActive(pathname: string, item: NavItem): boolean {
  if (item.external) return false;

  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return path === item.href || path.startsWith(`${item.href}/`);
}

/**
 * The id of the item to highlight for `pathname`, or null. When several
 * match (e.g. /department and /department/approvals), the longest wins.
 */
export function getActiveNavItemId(
  pathname: string,
  items: NavItem[],
): string | null {
  let active: NavItem | null = null;

  for (const item of items) {
    if (
      isNavItemActive(pathname, item) &&
      (!active || item.href.length > active.href.length)
    ) {
      active = item;
    }
  }

  return active?.id ?? null;
}
