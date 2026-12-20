import type { SystemRole } from "@/generated/prisma/enums";

/*
 * Sidebar menu config. Plain data only (no React), so it can be unit-tested
 * and passed from the server layout to the client sidebar.
 *
 * Role-only pages go in `sections` ("Department" for Department Heads,
 * "People" for HR, "Admin" for IT admins), with a `roles` list on each
 * item. A section with no visible items is left out.
 */

export type NavIconName =
  | "dashboard"
  | "timesheet"
  | "projects"
  | "insights"
  | "calendar"
  | "people"
  | "approvals"
  | "requests"
  | "settings"
  | "help";

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: NavIconName;
  /** Roles that can see this item. Missing or empty means everyone. */
  roles?: readonly SystemRole[];
  /**
   * Shown only to people with this capability, worked out from records
   * rather than job titles (e.g. "reviewer": manages a project, heads a
   * department, is a senior reviewer, or has reviews assigned).
   */
  requires?: "reviewer";
  /** Leaves the app (for example a mailto: link), so it is never "current". */
  external?: boolean;
  /**
   * Pages outside `href` that also belong to this item, as path prefixes
   * (anything starting with one). They win over a plain `href` match.
   */
  alsoActiveFor?: readonly string[];
}

/** A labelled group under the main menu, e.g. "People" for HR */
export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

export interface NavConfig {
  /** Main menu at the top of the sidebar */
  main: NavItem[];
  /** Labelled groups below the main menu */
  sections: NavSection[];
  /** Items pinned to the bottom, above the profile button */
  footer: NavItem[];
}

/** Item id -> number shown in a red badge (hidden at 0) */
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
        // One inbox for every reviewer: PMs, Department Heads, senior
        // reviewers and HR (policy exceptions)
        id: "approvals",
        label: "Time approvals",
        href: "/approvals",
        icon: "approvals",
        requires: "reviewer",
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
    sections: [
      {
        id: "department",
        label: "Department",
        items: [
          {
            id: "department-projects",
            label: "Projects",
            href: "/department/projects",
            icon: "projects",
            roles: ["DEPARTMENT_HEAD"],
            // A Department Head reaches project team pages from here, so
            // those stay under Department > Projects rather than My projects
            alsoActiveFor: ["/projects/"],
          },
        ],
      },
      {
        id: "people",
        label: "People",
        items: [
          {
            id: "employees",
            label: "Employees",
            href: "/hr/employees",
            icon: "people",
            roles: ["HR"],
          },
        ],
      },
      {
        id: "admin",
        label: "Admin",
        items: [
          {
            // F6: approve or reject project managers' Jira and GitHub requests
            id: "connector-requests",
            label: "Connector requests",
            href: "/admin/connector-requests",
            icon: "requests",
            roles: ["IT_ADMIN"],
          },
        ],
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

/** What a person can do beyond their role, from records */
export interface NavCapabilities {
  reviewer?: boolean;
}

/** The menu a person with this role sees, in display order. */
export function getNavItems(
  role: SystemRole,
  config: NavConfig = buildNavConfig(),
  capabilities: NavCapabilities = {},
): NavConfig {
  const isVisibleTo = (item: NavItem, itemRole: SystemRole) =>
    (!item.roles || item.roles.length === 0 || item.roles.includes(itemRole)) &&
    (!item.requires || capabilities[item.requires] === true);
  return {
    main: config.main.filter((item) => isVisibleTo(item, role)),
    sections: config.sections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => isVisibleTo(item, role)),
      }))
      .filter((section) => section.items.length > 0),
    footer: config.footer.filter((item) => isVisibleTo(item, role)),
  };
}

/** Every item in the menu, in display order */
export function getAllNavItems(nav: NavConfig): NavItem[] {
  return [
    ...nav.main,
    ...nav.sections.flatMap((section) => section.items),
    ...nav.footer,
  ];
}

/** True when `pathname` is the item's page or one of its sub-pages. */
export function isNavItemActive(pathname: string, item: NavItem): boolean {
  if (item.external) return false;

  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return path === item.href || path.startsWith(`${item.href}/`);
}

/**
 * The id of the item to highlight for `pathname`, or null. An item's
 * `alsoActiveFor` pages come first; otherwise, when several match (e.g.
 * /department and /department/approvals), the longest href wins.
 */
export function getActiveNavItemId(
  pathname: string,
  items: NavItem[],
): string | null {
  const claimed = items.find(
    (item) =>
      !item.external &&
      item.alsoActiveFor?.some((prefix) => pathname.startsWith(prefix)),
  );
  if (claimed) return claimed.id;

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
