import { describe, expect, it } from "vitest";
import {
  describeHistoryEntry,
  EMPLOYEE_AUDIT_ACTIONS,
  formatHistoryTime,
  getEmployeeChanges,
  getEmployeeStatus,
  getRoleOptions,
  getSelfChangeError,
  nextEmployeeNo,
  SELF_DEACTIVATE_ERROR,
  SELF_ROLE_ERROR,
  type EmployeeSnapshot,
} from "@/lib/employees";

describe("next employee number", () => {
  it("starts at SG-001 when there are no employees", () => {
    expect(nextEmployeeNo([])).toBe("SG-001");
  });

  it("follows the highest number in use, e.g. SG-008 -> SG-009", () => {
    const existing = Array.from(
      { length: 8 },
      (_, index) => `SG-00${index + 1}`,
    );

    expect(nextEmployeeNo(existing)).toBe("SG-009");
  });

  it("doesn't refill gaps left in the numbers", () => {
    expect(nextEmployeeNo(["SG-001", "SG-002", "SG-005"])).toBe("SG-006");
    expect(nextEmployeeNo(["SG-008"])).toBe("SG-009");
  });

  it("works whatever order the numbers come in", () => {
    expect(nextEmployeeNo(["SG-010", "SG-003", "SG-007"])).toBe("SG-011");
  });

  it("ignores numbers in another format", () => {
    expect(nextEmployeeNo(["SG-002", "TEMP-900", "SG-1000"])).toBe("SG-003");
  });

  it("uses a free gap only once SG-999 is taken", () => {
    expect(nextEmployeeNo(["SG-001", "SG-999"])).toBe("SG-002");
  });

  it("returns null when every number is used", () => {
    const all = Array.from(
      { length: 999 },
      (_, index) => `SG-${String(index + 1).padStart(3, "0")}`,
    );

    expect(nextEmployeeNo(all)).toBeNull();
  });
});

describe("employee status", () => {
  it("is Not signed in yet before their first sign-in", () => {
    expect(getEmployeeStatus({ isActive: true, userId: null })).toBe(
      "not-signed-in",
    );
  });

  it("is Active once their Microsoft account is linked", () => {
    expect(getEmployeeStatus({ isActive: true, userId: "user_1" })).toBe(
      "active",
    );
  });

  it("is Deactivated whether or not they ever signed in", () => {
    expect(getEmployeeStatus({ isActive: false, userId: "user_1" })).toBe(
      "deactivated",
    );
    expect(getEmployeeStatus({ isActive: false, userId: null })).toBe(
      "deactivated",
    );
  });
});

describe("changes HR can't make to their own profile", () => {
  const hr = "emp_hr";

  it("stops HR deactivating themselves", () => {
    expect(getSelfChangeError(hr, hr, { isActive: false })).toBe(
      SELF_DEACTIVATE_ERROR,
    );
  });

  it.each([
    "EMPLOYEE",
    "PROJECT_MANAGER",
    "DEPARTMENT_HEAD",
    "IT_ADMIN",
  ] as const)("stops HR changing their own role to %s", (systemRole) => {
    expect(getSelfChangeError(hr, hr, { systemRole })).toBe(SELF_ROLE_ERROR);
  });

  it("lets HR save their own profile when they stay HR", () => {
    expect(getSelfChangeError(hr, hr, { systemRole: "HR" })).toBeNull();
    expect(getSelfChangeError(hr, hr, { isActive: true })).toBeNull();
  });

  it("lets HR deactivate other people and change their roles", () => {
    expect(getSelfChangeError(hr, "emp_other", { isActive: false })).toBeNull();
    expect(
      getSelfChangeError(hr, "emp_other", { systemRole: "EMPLOYEE" }),
    ).toBeNull();
  });
});

describe("role options", () => {
  it("offers Employee, Department Head, HR and IT admin", () => {
    expect(getRoleOptions()).toEqual([
      "EMPLOYEE",
      "DEPARTMENT_HEAD",
      "HR",
      "IT_ADMIN",
    ]);
  });

  it("keeps Project manager for someone who already has it", () => {
    expect(getRoleOptions("PROJECT_MANAGER")).toContain("PROJECT_MANAGER");
    expect(getRoleOptions("IT_ADMIN")).not.toContain("PROJECT_MANAGER");
  });
});

describe("history", () => {
  const before: EmployeeSnapshot = {
    fullName: "Imran Hashim",
    employeeNo: "SG-006",
    email: "imran@example.com",
    jobTitle: "System Administrator",
    department: "IT Operations",
    systemRole: "EMPLOYEE",
    employmentType: "FULL_TIME",
  };

  it("records only the fields that changed, in form order", () => {
    const changes = getEmployeeChanges(before, {
      ...before,
      systemRole: "IT_ADMIN",
      jobTitle: "Senior System Administrator",
    });

    expect(changes).toEqual([
      {
        field: "jobTitle",
        from: "System Administrator",
        to: "Senior System Administrator",
      },
      { field: "systemRole", from: "EMPLOYEE", to: "IT_ADMIN" },
    ]);
    expect(getEmployeeChanges(before, { ...before })).toEqual([]);
  });

  it("describes each kind of entry", () => {
    const changes = getEmployeeChanges(before, {
      ...before,
      systemRole: "IT_ADMIN",
      employmentType: "PART_TIME",
    });

    expect(
      describeHistoryEntry(EMPLOYEE_AUDIT_ACTIONS.updated, { changes }),
    ).toEqual([
      "Role changed to IT admin",
      "Employment type changed to Part-time",
    ]);
    expect(describeHistoryEntry(EMPLOYEE_AUDIT_ACTIONS.created, null)).toEqual([
      "Added",
    ]);
    expect(
      describeHistoryEntry(EMPLOYEE_AUDIT_ACTIONS.deactivated, null),
    ).toEqual(["Deactivated"]);
    expect(
      describeHistoryEntry(EMPLOYEE_AUDIT_ACTIONS.reactivated, null),
    ).toEqual(["Reactivated"]);
  });

  it("copes with unexpected saved details", () => {
    expect(
      describeHistoryEntry(EMPLOYEE_AUDIT_ACTIONS.updated, { changes: "x" }),
    ).toEqual(["Details updated"]);
  });

  it("shows times like 17 Dec, 09:15 in the company's time zone", () => {
    const now = new Date("2026-12-17T12:00:00Z");

    // 03:45 UTC is 09:15 in Sri Lanka (UTC+5:30)
    expect(formatHistoryTime(new Date("2026-12-17T03:45:00Z"), now)).toBe(
      "17 Dec, 09:15",
    );
    expect(formatHistoryTime(new Date("2025-03-02T03:45:00Z"), now)).toBe(
      "2 Mar 2025, 09:15",
    );
  });
});
