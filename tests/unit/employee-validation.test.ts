import { describe, expect, it } from "vitest";
import {
  EMPLOYEE_FORM_FIELDS,
  errorSummary,
  readEmployeeForm,
  validateEmployee,
  type EmployeeFormValues,
} from "@/lib/validation/employee";

const VALID: EmployeeFormValues = {
  fullName: "Malsha Dissanayake",
  employeeNo: "SG-009",
  email: "malsha@example.com",
  jobTitle: "UI/UX Designer",
  departmentId: "dept_design",
  systemRole: "EMPLOYEE",
  employmentType: "FULL_TIME",
};

function errorsFor(values: Partial<EmployeeFormValues>) {
  const result = validateEmployee({ ...VALID, ...values });
  return result.success ? {} : result.errors;
}

describe("employee form validation", () => {
  it("accepts a complete, valid form", () => {
    const result = validateEmployee(VALID);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(VALID);
    }
  });

  it("trims spaces, stores the email in lowercase and the number in capitals", () => {
    const result = validateEmployee({
      ...VALID,
      fullName: "  Malsha Dissanayake ",
      email: " Malsha@Example.COM ",
      employeeNo: " sg-009 ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.fullName).toBe("Malsha Dissanayake");
      expect(result.data.email).toBe("malsha@example.com");
      expect(result.data.employeeNo).toBe("SG-009");
    }
  });

  it.each(EMPLOYEE_FORM_FIELDS)("requires %s", (field) => {
    const errors = errorsFor({ [field]: "" });

    expect(Object.keys(errors)).toEqual([field]);
    expect(errors[field]).toBeTruthy();
  });

  it("treats a field of only spaces as missing", () => {
    expect(errorsFor({ fullName: "   " }).fullName).toBe(
      "Enter their full name.",
    );
  });

  it("reports every invalid field at once, one message each", () => {
    const result = validateEmployee({
      ...VALID,
      fullName: "",
      email: "",
      jobTitle: "",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors).toEqual({
        fullName: "Enter their full name.",
        email: "Enter their work email.",
        jobTitle: "Enter their job title.",
      });
    }
  });

  it("still gives the cleaned-up valid fields when others fail", () => {
    // So the server can say a valid email is taken in the same round
    const result = validateEmployee({
      ...VALID,
      employeeNo: "SG-9",
      email: " Imran@Example.com ",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(Object.keys(result.errors)).toEqual(["employeeNo"]);
      expect(result.valid.email).toBe("imran@example.com");
      expect(result.valid.employeeNo).toBeUndefined();
    }
  });

  it.each(["malsha", "malsha@", "@example.com", "malsha@example", "a b@c.com"])(
    "rejects the email %j",
    (email) => {
      expect(errorsFor({ email }).email).toBe(
        "Enter a valid email address, like name@company.com.",
      );
    },
  );

  it.each(["SG-9", "SG-0009", "SG009", "XY-001", "SG-00A", "009"])(
    "rejects the employee number %j",
    (employeeNo) => {
      expect(errorsFor({ employeeNo }).employeeNo).toBe(
        "Use the format SG- followed by three digits, e.g. SG-009.",
      );
    },
  );

  it("rejects a role or employment type that doesn't exist", () => {
    expect(errorsFor({ systemRole: "OWNER" }).systemRole).toBe(
      "Choose a system role.",
    );
    expect(errorsFor({ employmentType: "INTERN" }).employmentType).toBe(
      "Choose an employment type.",
    );
  });

  it("reads missing form fields as empty text", () => {
    const formData = new FormData();
    formData.set("fullName", "Malsha Dissanayake");

    expect(readEmployeeForm(formData)).toEqual({
      fullName: "Malsha Dissanayake",
      employeeNo: "",
      email: "",
      jobTitle: "",
      departmentId: "",
      systemRole: "",
      employmentType: "",
    });
  });

  it("counts the problems in the error banner", () => {
    expect(errorSummary(1, "add")).toBe(
      "1 thing needs fixing before this employee can be added.",
    );
    expect(errorSummary(2, "add")).toBe(
      "2 things need fixing before this employee can be added.",
    );
    expect(errorSummary(3, "edit")).toBe(
      "3 things need fixing before these changes can be saved.",
    );
  });
});
