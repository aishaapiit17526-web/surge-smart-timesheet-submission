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
const NOT_DEPARTMENT_HEAD = ALL_ROLES.filter(
  (role) => role !== SystemRole.DEPARTMENT_HEAD,
);
const NOT_IT_ADMIN = ALL_ROLES.filter((role) => role !== SystemRole.IT_ADMIN);
const config = buildNavConfig("it-support@example.com");
const ids = (items: NavItem[]) => items.map((item) => item.id);
const sectionIds = (nav: NavConfig) =>
  nav.sections.map((section) => section.id);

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

    expect(sectionIds(nav)).not.toContain("people");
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

describe("Department section", () => {
  it("shows Department > Projects to a Department Head", () => {
    const nav = getNavItems(SystemRole.DEPARTMENT_HEAD, config);

    expect(sectionIds(nav)).toEqual(["department"]);
    expect(nav.sections[0].label).toBe("Department");
    expect(ids(nav.sections[0].items)).toEqual(["department-projects"]);
    expect(nav.sections[0].items.map((item) => item.href)).toEqual([
      "/department/projects",
    ]);
  });

  it("keeps the Department Head's normal menu, including My projects", () => {
    const nav = getNavItems(SystemRole.DEPARTMENT_HEAD, config);

    expect(ids(getAllNavItems(nav))).toEqual([
      "dashboard",
      "timesheet",
      "projects",
      "insights",
      "calendar",
      "department-projects",
      "settings",
      "help",
    ]);
  });

  it.each(NOT_DEPARTMENT_HEAD)(
    "hides the whole Department section from %s",
    (role) => {
      const nav = getNavItems(role, config);

      expect(sectionIds(nav)).not.toContain("department");
      expect(ids(getAllNavItems(nav))).not.toContain("department-projects");
      expect(ids(getAllNavItems(nav))).not.toContain("approvals");
    },
  );

  it("still shows HR only the People section", () => {
    expect(sectionIds(getNavItems(SystemRole.HR, config))).toEqual(["people"]);
  });

  it("shows no sections at all to employees", () => {
    expect(getNavItems(SystemRole.EMPLOYEE, config).sections).toEqual([]);
  });
});

describe("Time approvals", () => {
  it.each(ALL_ROLES)("shows Time approvals to a reviewer (%s), after My timesheet", (role) => {
    const nav = getNavItems(role, config, { reviewer: true });

    expect(ids(nav.main)).toEqual([
      "dashboard",
      "timesheet",
      "approvals",
      "projects",
      "insights",
      "calendar",
    ]);
    expect(nav.main[2]).toMatchObject({ label: "Time approvals", href: "/approvals" });
  });

  it.each(ALL_ROLES)("hides Time approvals from %s without reviews to do", (role) => {
    expect(ids(getAllNavItems(getNavItems(role, config)))).not.toContain("approvals");
  });
});

describe("Admin section", () => {
  it("shows Admin > Connector requests to IT admins", () => {
    const nav = getNavItems(SystemRole.IT_ADMIN, config);

    expect(sectionIds(nav)).toEqual(["admin"]);
    expect(nav.sections[0].label).toBe("Admin");
    expect(nav.sections[0].items).toEqual([
      expect.objectContaining({
        id: "connector-requests",
        label: "Connector requests",
        href: "/admin/connector-requests",
      }),
    ]);
  });

  it("keeps the IT admin's normal menu", () => {
    const nav = getNavItems(SystemRole.IT_ADMIN, config);

    expect(ids(nav.main)).toContain("projects");
    expect(ids(nav.footer)).toEqual(["settings", "help"]);
  });

  it.each(NOT_IT_ADMIN)("hides the whole Admin section from %s", (role) => {
    const nav = getNavItems(role, config);

    expect(sectionIds(nav)).not.toContain("admin");
    expect(ids(getAllNavItems(nav))).not.toContain("connector-requests");
  });

  it("highlights Connector requests on its page, whatever the tab", () => {
    const items = getAllNavItems(getNavItems(SystemRole.IT_ADMIN, config));

    expect(getActiveNavItemId("/admin/connector-requests", items)).toBe(
      "connector-requests",
    );  });
});

describe("active menu item", () => {
  const items = getAllNavItems(config);

  it.each([
    ["/dashboard", "dashboard"],
    ["/timesheet", "timesheet"],
    ["/timesheet/2026-12-14", "timesheet"],
    ["/projects", "projects"],
    ["/settings/connections", "settings"],
    ["/calendar/", "calendar"],
    ["/hr/employees", "employees"],
    ["/hr/employees/new", "employees"],
    ["/hr/employees/cm123abc", "employees"],
    ["/department/projects", "department-projects"],
    ["/approvals", "approvals"],
    ["/approvals/cm123abc", "approvals"],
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

  describe("project team pages", () => {
    const activeFor = (role: SystemRole, pathname: string) =>
      getActiveNavItemId(pathname, getAllNavItems(getNavItems(role, config)));

    it("stay under Department > Projects for a Department Head", () => {
      expect(
        activeFor(SystemRole.DEPARTMENT_HEAD, "/projects/abc123/team"),
      ).toBe("department-projects");
    });

    it("still highlight My projects on a Department Head's own list", () => {
      expect(activeFor(SystemRole.DEPARTMENT_HEAD, "/projects")).toBe(
        "projects",
      );
    });

    it.each(NOT_DEPARTMENT_HEAD)("highlight My projects for %s", (role) => {
      expect(activeFor(role, "/projects/abc123/team")).toBe("projects");
    });
  });
});
