import { describe, expect, it } from "vitest";
import {
  ASSIGNABLE_PROJECT_ROLES,
  PROJECT_MANAGER_ROLE,
  PROJECT_ROLES,
} from "@/lib/config/project-roles";
import {
  buildTeam,
  CHANGE_MANAGER_ROLE_ERROR,
  describeMissingRoles,
  describeOtherProjects,
  describePeopleWithoutProject,
  describeRoleStatus,
  findPeopleWithoutProject,
  formatAddButtonLabel,
  formatAddedDate,
  formatAddedPhrase,
  getAddMembersError,
  getLedDepartmentId,
  getMembersWithoutRole,
  getProjectPermissions,
  getRemoveMemberError,
  getRoleChangeError,
  REMOVE_MANAGER_ERROR,
  RESERVED_ROLE_ERROR,
  UNKNOWN_ROLE_ERROR,
  type AddMemberCandidate,
  type ProjectAccessInfo,
} from "@/lib/project-team";
import {
  addMembersSchema,
  setMemberRoleSchema,
} from "@/lib/validation/project-team";

const TECHNOLOGY = "dept-technology";
const DESIGN = "dept-design";

// EduTrack: Technology, managed by the PM, with one other member
const project: ProjectAccessInfo = {
  departmentId: TECHNOLOGY,
  managerId: "pm",
  memberIds: ["pm", "member"],
};

describe("getProjectPermissions", () => {
  it("lets the Department Head of the project's department add and remove people", () => {
    expect(
      getProjectPermissions(
        { id: "head", ledDepartmentId: TECHNOLOGY },
        project,
      ),
    ).toEqual({ canAddRemove: true, canSetRoles: false, canView: true });
  });

  it("gives the Department Head of another department no access", () => {
    expect(
      getProjectPermissions(
        { id: "other-head", ledDepartmentId: DESIGN },
        project,
      ),
    ).toEqual({ canAddRemove: false, canSetRoles: false, canView: false });
  });

  it("lets a Department Head of another department who is on the team only look", () => {
    expect(
      getProjectPermissions({ id: "member", ledDepartmentId: DESIGN }, project),
    ).toEqual({ canAddRemove: false, canSetRoles: false, canView: true });
  });

  it("lets the project's PM set roles, but not add or remove people", () => {
    expect(
      getProjectPermissions({ id: "pm", ledDepartmentId: null }, project),
    ).toEqual({ canAddRemove: false, canSetRoles: true, canView: true });
  });

  it("lets the PM set roles even if their own assignment is missing", () => {
    expect(
      getProjectPermissions(
        { id: "pm", ledDepartmentId: null },
        { ...project, memberIds: ["member"] },
      ),
    ).toEqual({ canAddRemove: false, canSetRoles: true, canView: true });
  });

  it("lets a team member only look", () => {
    expect(
      getProjectPermissions({ id: "member", ledDepartmentId: null }, project),
    ).toEqual({ canAddRemove: false, canSetRoles: false, canView: true });
  });

  it("gives an outsider no access", () => {
    expect(
      getProjectPermissions({ id: "stranger", ledDepartmentId: null }, project),
    ).toEqual({ canAddRemove: false, canSetRoles: false, canView: false });
  });

  it("gives someone who is both the Department Head and the PM both sets of controls", () => {
    expect(
      getProjectPermissions({ id: "pm", ledDepartmentId: TECHNOLOGY }, project),
    ).toEqual({ canAddRemove: true, canSetRoles: true, canView: true });
  });
});

describe("getLedDepartmentId", () => {
  it("is the department a Department Head is set as head of", () => {
    expect(
      getLedDepartmentId(
        { systemRole: "DEPARTMENT_HEAD", departmentId: TECHNOLOGY },
        DESIGN,
      ),
    ).toBe(DESIGN);
  });

  it("falls back to the Department Head's own department", () => {
    expect(
      getLedDepartmentId(
        { systemRole: "DEPARTMENT_HEAD", departmentId: TECHNOLOGY },
        null,
      ),
    ).toBe(TECHNOLOGY);
  });

  it.each(["EMPLOYEE", "PROJECT_MANAGER", "HR", "IT_ADMIN"] as const)(
    "is null for %s, even if set as a department's head",
    (systemRole) => {
      expect(
        getLedDepartmentId({ systemRole, departmentId: TECHNOLOGY }, DESIGN),
      ).toBeNull();
    },
  );
});

describe("adding people", () => {
  const team = {
    departmentId: TECHNOLOGY,
    departmentName: "Technology",
    managerId: "pm",
    memberIds: ["pm", "sachini"],
  };
  const person = (
    id: string,
    overrides: Partial<AddMemberCandidate> = {},
  ): AddMemberCandidate => ({
    id,
    fullName: `Person ${id}`,
    departmentId: TECHNOLOGY,
    isActive: true,
    ...overrides,
  });

  it("allows active people from the project's department", () => {
    expect(
      getAddMembersError(
        team,
        ["imesh", "ravindu"],
        [person("imesh"), person("ravindu")],
      ),
    ).toBeNull();
  });

  it("refuses someone from another department", () => {
    expect(
      getAddMembersError(
        team,
        ["nadeesha"],
        [
          person("nadeesha", {
            fullName: "Nadeesha Fernando",
            departmentId: DESIGN,
          }),
        ],
      ),
    ).toBe(
      "Nadeesha Fernando isn't in Technology, so they can't join this project.",
    );
  });

  it("refuses a deactivated employee", () => {
    expect(
      getAddMembersError(
        team,
        ["imesh"],
        [person("imesh", { fullName: "Imesh Fernando", isActive: false })],
      ),
    ).toBe("Imesh Fernando has been deactivated, so they can't be added.");
  });

  it("refuses someone already on the team", () => {
    expect(
      getAddMembersError(
        team,
        ["sachini"],
        [person("sachini", { fullName: "Sachini Rajapaksha" })],
      ),
    ).toBe("Sachini Rajapaksha is already on this team.");
  });

  it("refuses the PM, who is always on the team", () => {
    expect(
      getAddMembersError(
        { ...team, memberIds: [] },
        ["pm"],
        [person("pm", { fullName: "Tharushi Silva" })],
      ),
    ).toBe("Tharushi Silva is already on this team.");
  });

  it("refuses the whole list if one person can't be added", () => {
    expect(
      getAddMembersError(
        team,
        ["imesh", "nadeesha"],
        [person("imesh"), person("nadeesha", { departmentId: DESIGN })],
      ),
    ).not.toBeNull();
  });

  it("refuses someone who doesn't exist", () => {
    expect(getAddMembersError(team, ["ghost"], [])).toBe(
      "One of these people couldn't be found. Refresh the page and try again.",
    );
  });

  it("needs at least one person", () => {
    expect(getAddMembersError(team, [], [])).toBe(
      "Choose at least one person to add.",
    );
    expect(
      addMembersSchema.safeParse({ projectId: "p1", employeeIds: [] }).success,
    ).toBe(false);
  });

  it("adds each person once, even if they were sent twice", () => {
    const parsed = addMembersSchema.parse({
      projectId: "p1",
      employeeIds: ["imesh", "imesh", "ravindu"],
    });

    expect(parsed.employeeIds).toEqual(["imesh", "ravindu"]);
  });
});

describe("the PM's row is locked", () => {
  const edu = { managerId: "pm" };

  it("never lets the PM be removed", () => {
    expect(getRemoveMemberError(edu, "pm")).toBe(REMOVE_MANAGER_ERROR);
    expect(getRemoveMemberError(edu, "sachini")).toBeNull();
  });

  it.each(ASSIGNABLE_PROJECT_ROLES)(
    "never changes the PM's role, even to %s",
    (role) => {
      expect(getRoleChangeError(edu, "pm", role)).toBe(
        CHANGE_MANAGER_ROLE_ERROR,
      );
    },
  );

  it("doesn't let anyone else get the Project Manager role", () => {
    expect(getRoleChangeError(edu, "sachini", PROJECT_MANAGER_ROLE)).toBe(
      RESERVED_ROLE_ERROR,
    );
  });

  it("accepts the reserved role in the request, so the rule can refuse it with its own message", () => {
    expect(
      setMemberRoleSchema.safeParse({
        projectId: "p1",
        employeeId: "sachini",
        role: PROJECT_MANAGER_ROLE,
      }).success,
    ).toBe(true);
  });

  it.each(ASSIGNABLE_PROJECT_ROLES)("lets the PM give someone %s", (role) => {
    expect(getRoleChangeError(edu, "sachini", role)).toBeNull();
  });

  it("refuses a role that isn't in the list", () => {
    expect(getRoleChangeError(edu, "sachini", "Wizard")).toBe(
      UNKNOWN_ROLE_ERROR,
    );
    expect(
      setMemberRoleSchema.safeParse({
        projectId: "p1",
        employeeId: "sachini",
        role: "Wizard",
      }).success,
    ).toBe(false);
  });

  it("offers every role except Project Manager in the dropdown", () => {
    expect(ASSIGNABLE_PROJECT_ROLES).not.toContain(PROJECT_MANAGER_ROLE);
    expect(ASSIGNABLE_PROJECT_ROLES).toHaveLength(PROJECT_ROLES.length - 1);
  });
});

describe("buildTeam", () => {
  const created = new Date("2026-11-01T00:00:00Z");
  const manager = {
    id: "pm",
    fullName: "Tharushi Silva",
    jobTitle: "Project Manager",
  };
  const assignment = (
    employeeId: string,
    fullName: string,
    projectRole: string | null,
    assignedAt: string,
  ) => ({
    employeeId,
    projectRole,
    assignedAt: new Date(assignedAt),
    employee: { fullName, jobTitle: "Software Engineer" },
  });

  it("puts the PM first, always as Project Manager, then everyone in the order they were added", () => {
    const team = buildTeam({ manager, createdAt: created }, [
      assignment("hiruni", "Hiruni Senanayake", null, "2026-12-18T04:00:00Z"),
      // Even a wrong role on the PM's own assignment shows as Project Manager
      assignment("pm", "Tharushi Silva", "QA Engineer", "2026-11-12T04:00:00Z"),
      assignment(
        "sachini",
        "Sachini Rajapaksha",
        "Frontend Developer",
        "2026-11-12T05:00:00Z",
      ),
    ]);

    expect(team.map((member) => member.employeeId)).toEqual([
      "pm",
      "sachini",
      "hiruni",
    ]);
    expect(team[0]).toMatchObject({
      isManager: true,
      projectRole: PROJECT_MANAGER_ROLE,
      assignedAt: new Date("2026-11-12T04:00:00Z"),
    });
  });

  it("still shows the PM if their assignment is missing", () => {
    const team = buildTeam({ manager, createdAt: created }, []);

    expect(team).toHaveLength(1);
    expect(team[0]).toMatchObject({ employeeId: "pm", assignedAt: created });
  });

  it("counts only members (never the PM) without a role", () => {
    const team = buildTeam({ manager, createdAt: created }, [
      assignment("pm", "Tharushi Silva", null, "2026-11-12T04:00:00Z"),
      assignment("hiruni", "Hiruni Senanayake", null, "2026-12-18T04:00:00Z"),
      assignment(
        "sachini",
        "Sachini Rajapaksha",
        "Frontend Developer",
        "2026-11-12T05:00:00Z",
      ),
    ]);

    expect(
      getMembersWithoutRole(team).map((member) => member.employeeId),
    ).toEqual(["hiruni"]);
  });
});

describe("people without a project", () => {
  const people = [
    {
      id: "ravindu",
      fullName: "Ravindu Silva",
      isActive: true,
      projectCount: 0,
    },
    {
      id: "sachini",
      fullName: "Sachini Rajapaksha",
      isActive: true,
      projectCount: 1,
    },
    {
      id: "imesh",
      fullName: "Imesh Fernando",
      isActive: true,
      projectCount: 0,
    },
    { id: "old", fullName: "Old Employee", isActive: false, projectCount: 0 },
    {
      id: "dinuka",
      fullName: "Dinuka Abeysekara",
      isActive: true,
      projectCount: 2,
    },
    { id: "head", fullName: "Ruwan Perera", isActive: true, projectCount: 0 },
  ];

  it("counts only active people with no project, by name", () => {
    expect(
      findPeopleWithoutProject(people).map((person) => person.fullName),
    ).toEqual(["Imesh Fernando", "Ravindu Silva", "Ruwan Perera"]);
  });

  it("leaves out the Department Head who is looking at the list", () => {
    const names = findPeopleWithoutProject(people, "head").map(
      (person) => person.fullName,
    );

    expect(names).toEqual(["Imesh Fernando", "Ravindu Silva"]);
    expect(names).toHaveLength(2);
  });

  it("is empty when everyone is on a project", () => {
    expect(
      findPeopleWithoutProject(people.filter((p) => p.projectCount > 0)),
    ).toEqual([]);
  });

  it("names them in the callout", () => {
    expect(
      describePeopleWithoutProject(
        ["Imesh Fernando", "Ravindu Silva"],
        "Technology",
      ),
    ).toEqual({
      title: "2 people in Technology aren't on any project",
      detail:
        "Imesh Fernando and Ravindu Silva can't log project time until you add them to a team.",
    });
  });

  it("uses the singular for one person", () => {
    expect(
      describePeopleWithoutProject(["Imesh Fernando"], "Technology")?.title,
    ).toBe("1 person in Technology isn't on any project");
  });

  it("hides the callout when nobody is left out", () => {
    expect(describePeopleWithoutProject([], "Technology")).toBeNull();
  });
});

describe("wording", () => {
  it("describes who still needs a role on a project card", () => {
    expect(describeRoleStatus(0)).toBe("Everyone has a role");
    expect(describeRoleStatus(1)).toBe("1 person has no role yet");
    expect(describeRoleStatus(3)).toBe("3 people have no role yet");
  });

  it("names one person in the PM's banner, or counts several", () => {
    const now = new Date("2026-12-18T06:00:00Z");

    expect(
      describeMissingRoles(
        [
          {
            fullName: "Hiruni Senanayake",
            assignedAt: new Date("2026-12-18T03:00:00Z"),
          },
        ],
        now,
      ),
    ).toEqual({
      name: "Hiruni Senanayake",
      text: " was added today and needs a role.",
    });
    expect(
      describeMissingRoles(
        [
          { fullName: "A", assignedAt: now },
          { fullName: "B", assignedAt: now },
        ],
        now,
      ),
    ).toEqual({ name: null, text: "2 people need a role." });
    expect(describeMissingRoles([], now)).toBeNull();
  });

  it("says where else someone in the Add people list works", () => {
    expect(describeOtherProjects(["FitPulse"], ["FitPulse"])).toBe(
      "PM of FitPulse",
    );
    expect(describeOtherProjects([], ["FitPulse"])).toBe("On FitPulse");
    expect(describeOtherProjects([], ["FitPulse", "EduTrack"])).toBe(
      "On FitPulse and 1 more",
    );
    expect(describeOtherProjects([], [])).toBeNull();
  });

  it("counts the selection on the Add button", () => {
    expect(formatAddButtonLabel(0)).toBe("Add people");
    expect(formatAddButtonLabel(1)).toBe("Add 1 person");
    expect(formatAddButtonLabel(2)).toBe("Add 2 people");
  });
});

describe("formatAddedDate (Sri Lanka time)", () => {
  // 18 Dec 2026, 11:30 in Colombo
  const now = new Date("2026-12-18T06:00:00Z");

  it.each([
    ["2026-12-18T00:00:00Z", "Today"], // 05:30 in Colombo
    ["2026-12-17T18:31:00Z", "Today"], // 00:01 in Colombo
    ["2026-12-17T18:29:00Z", "Yesterday"], // 23:59 on the 17th in Colombo
    ["2026-11-12T04:00:00Z", "12 Nov"],
    ["2025-11-12T04:00:00Z", "12 Nov 2025"],
  ])("%s is %s", (date, expected) => {
    expect(formatAddedDate(new Date(date), now)).toBe(expected);
  });

  it("reads well in a sentence", () => {
    expect(formatAddedPhrase(new Date("2026-12-18T01:00:00Z"), now)).toBe(
      "today",
    );
    expect(formatAddedPhrase(new Date("2026-12-17T01:00:00Z"), now)).toBe(
      "yesterday",
    );
    expect(formatAddedPhrase(new Date("2026-11-12T04:00:00Z"), now)).toBe(
      "on 12 Nov",
    );
  });
});
