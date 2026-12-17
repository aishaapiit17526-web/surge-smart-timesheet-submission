import { describe, expect, it } from "vitest";
import { SystemRole } from "@/generated/prisma/enums";
import {
  buildNavConfig,
  getActiveNavItemId,
  getAllNavItems,
  getNavItems,
  isNavItemActive,
  type NavConfig,
  type NavItem,
} from "@/lib/navigation";

const ALL_ROLES = Object.values(SystemRole);
const NOT_HR = ALL_ROLES.filter((role) => role !== SystemRole.HR);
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
      sections: [],
      footer: [],
    };

    for (const role of ALL_ROLES) {
      expect(ids(getNavItems(role, openToAll).main)).toEqual(["news"]);
    }
  });
});

describe("People > Employees section", () => {
  it("shows People > Employees to HR, after the main menu", () => {
    const nav = getNavItems(SystemRole.HR, config);

    expect(nav.sections).toHaveLength(1);
    expect(nav.sections[0].label).toBe("People");
    expect(ids(nav.sections[0].items)).toEqual(["employees"]);
    expect(nav.sections[0].items[0].href).toBe("/hr/employees");
    expect(ids(getAllNavItems(nav))).toEqual([
      "dashboard",
      "timesheet",
      "projects",
      "insights",
      "calendar",
      "employees",
      "settings",
      "help",
    ]);
  });

  it.each(NOT_HR)("hides the whole People section from %s", (role) => {
    const nav = getNavItems(role, config);

    expect(nav.sections).toEqual([]);
    expect(ids(getAllNavItems(nav))).not.toContain("employees");
  });

  it("drops a section only when none of its items are visible", () => {
    const mixed: NavConfig = {
      main: [],
      sections: [
        {
          id: "team",
          label: "Team",
          items: [
            {
              id: "approvals",
              label: "Approvals",
              href: "/department/approvals",
              icon: "dashboard",
              roles: ["DEPARTMENT_HEAD"],
            },
            {
              id: "employees",
              label: "Employees",
              href: "/hr/employees",
              icon: "people",
              roles: ["HR"],
            },
          ],
        },
      ],
      footer: [],
    };

    expect(ids(getNavItems("HR", mixed).sections[0].items)).toEqual([
      "employees",
    ]);
    expect(getNavItems("EMPLOYEE", mixed).sections).toEqual([]);
  });
});

describe("active menu item", () => {
  const items = getAllNavItems(config);

  it.each([
    ["/dashboard", "dashboard"],
    ["/timesheet", "timesheet"],
    ["/timesheet/2026-12-14", "timesheet"],
    ["/projects/abc123/team", "projects"],
    ["/settings/connections", "settings"],
    ["/calendar/", "calendar"],
    ["/hr/employees", "employees"],
    ["/hr/employees/new", "employees"],
    ["/hr/employees/cm123abc", "employees"],
  ])("%s highlights %s", (pathname, expected) => {
    expect(getActiveNavItemId(pathname, items)).toBe(expected);
  });

  it.each(["/", "/sign-in", "/timesheets", "/hr"])(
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
