import { describe, expect, it } from "vitest";
import { SystemRole } from "@/generated/prisma/enums";
import {
  buildNavConfig,
  getActiveNavItemId,
  getNavItems,
  isNavItemActive,
  type NavConfig,
  type NavItem,
} from "@/lib/navigation";

const ALL_ROLES = Object.values(SystemRole);
const config = buildNavConfig("it-support@example.com");
const ids = (items: NavItem[]) => items.map((item) => item.id);

describe("getNavItems", () => {
  it.each(ALL_ROLES)("gives %s the employee menu in order", (role) => {
    const nav = getNavItems(role, config);

    expect(ids(nav.main)).toEqual([
      "dashboard",
      "timesheet",
      "projects",
      "insights",
      "calendar",
    ]);
    expect(ids(nav.footer)).toEqual(["settings", "help"]);
  });

  it("links the menu items to their pages", () => {
    const nav = getNavItems(SystemRole.EMPLOYEE, config);

    expect(nav.main.map((item) => item.href)).toEqual([
      "/dashboard",
      "/timesheet",
      "/projects",
      "/insights",
      "/calendar",
    ]);
    expect(nav.footer.map((item) => item.href)).toEqual([
      "/settings",
      "mailto:it-support@example.com",
    ]);
  });

  it("hides Get help when no IT support email is set", () => {
    const nav = getNavItems(SystemRole.EMPLOYEE, buildNavConfig(""));

    expect(ids(nav.footer)).toEqual(["settings"]);
  });

  it("hides an item with a roles list from everyone else", () => {
    const withHrSection: NavConfig = {
      main: [
        ...config.main,
        {
          id: "employees",
          label: "Employees",
          href: "/hr/employees",
          icon: "dashboard",
          roles: ["HR"],
        },
      ],
      footer: config.footer,
    };

    for (const role of ALL_ROLES) {
      const visible = ids(getNavItems(role, withHrSection).main);
      if (role === SystemRole.HR) {
        expect(visible).toContain("employees");
      } else {
        expect(visible).not.toContain("employees");
      }
    }
  });

  it("treats an empty roles list as everyone", () => {
    const openToAll: NavConfig = {
      main: [
        {
          id: "news",
          label: "News",
          href: "/news",
          icon: "dashboard",
          roles: [],
        },
      ],
      footer: [],
    };

    for (const role of ALL_ROLES) {
      expect(ids(getNavItems(role, openToAll).main)).toEqual(["news"]);
    }
  });
});

describe("active menu item", () => {
  const items = [...config.main, ...config.footer];

  it.each([
    ["/dashboard", "dashboard"],
    ["/timesheet", "timesheet"],
    ["/timesheet/2026-12-14", "timesheet"],
    ["/projects/abc123/team", "projects"],
    ["/settings/connections", "settings"],
    ["/calendar/", "calendar"],
  ])("%s highlights %s", (pathname, expected) => {
    expect(getActiveNavItemId(pathname, items)).toBe(expected);
  });

  it.each(["/", "/sign-in", "/timesheets", "/hr/employees"])(
    "%s highlights nothing",
    (pathname) => {
      expect(getActiveNavItemId(pathname, items)).toBeNull();
    },
  );

  it("prefers the most specific match", () => {
    const nested: NavItem[] = [
      {
        id: "department",
        label: "Department",
        href: "/department",
        icon: "dashboard",
      },
      {
        id: "approvals",
        label: "Approvals",
        href: "/department/approvals",
        icon: "dashboard",
      },
    ];

    expect(getActiveNavItemId("/department/approvals/42", nested)).toBe(
      "approvals",
    );
    expect(getActiveNavItemId("/department/projects", nested)).toBe(
      "department",
    );
  });

  it("never highlights a link that leaves the app", () => {
    const help = config.footer.find((item) => item.id === "help")!;

    expect(isNavItemActive("mailto:it-support@example.com", help)).toBe(false);
  });
});
