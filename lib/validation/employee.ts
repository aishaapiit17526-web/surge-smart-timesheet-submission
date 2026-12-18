import { z } from "zod";
import { EmploymentType, SystemRole } from "@/generated/prisma/enums";
import { EMPLOYEE_NO_PATTERN } from "@/lib/employees";

/*
 * Validation for the Add employee and Edit employee forms. The server always
 * runs this (never trusting the browser) before anything is saved.
 */

/** The form's fields, in the order they appear (used to focus the first error) */
export const EMPLOYEE_FORM_FIELDS = [
  "fullName",
  "employeeNo",
  "email",
  "jobTitle",
  "departmentId",
  "systemRole",
  "employmentType",
] as const;

export type EmployeeFormField = (typeof EMPLOYEE_FORM_FIELDS)[number];

/** Exactly what was typed, so it can be shown again after an error */
export type EmployeeFormValues = Record<EmployeeFormField, string>;

export type EmployeeFieldErrors = Partial<Record<EmployeeFormField, string>>;

function requiredText(message: string, maxLength: number, maxMessage: string) {
  return z.string().trim().min(1, message).max(maxLength, maxMessage);
}

export const employeeSchema = z.object({
  fullName: requiredText(
    "Enter their full name.",
    100,
    "Keep the name under 100 characters.",
  ),
  employeeNo: z
    .string()
    .trim()
    .toUpperCase()
    .min(1, "Enter an employee number.")
    .regex(
      EMPLOYEE_NO_PATTERN,
      "Use the format SG- followed by three digits, e.g. SG-009.",
    ),
  // Stored in lowercase, so the same address in different cases is one email
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Enter their work email.")
    .max(254, "Keep the email under 254 characters.")
    .pipe(z.email("Enter a valid email address, like name@company.com.")),
  jobTitle: requiredText(
    "Enter their job title.",
    100,
    "Keep the job title under 100 characters.",
  ),
  departmentId: z.string().trim().min(1, "Choose a department."),
  systemRole: z.enum(SystemRole, { error: "Choose a system role." }),
  employmentType: z.enum(EmploymentType, {
    error: "Choose an employment type.",
  }),
});

export type EmployeeInput = z.infer<typeof employeeSchema>;

function isFormField(value: unknown): value is EmployeeFormField {
  return EMPLOYEE_FORM_FIELDS.includes(value as EmployeeFormField);
}

/** Reads the form's fields as text. Anything missing becomes "". */
export function readEmployeeForm(formData: FormData): EmployeeFormValues {
  const values = {} as EmployeeFormValues;
  for (const field of EMPLOYEE_FORM_FIELDS) {
    const value = formData.get(field);
    values[field] = typeof value === "string" ? value : "";
  }
  return values;
}

/**
 * Checks the form. On failure, gives one message per invalid field, plus
 * the cleaned-up values of the fields that are fine (e.g. so the server can
 * still say a valid email is already taken).
 */
export function validateEmployee(values: EmployeeFormValues):
  | { success: true; data: EmployeeInput }
  | {
      success: false;
      errors: EmployeeFieldErrors;
      valid: Partial<Record<EmployeeFormField, string>>;
    } {
  const result = employeeSchema.safeParse(values);
  if (result.success) return { success: true, data: result.data };

  const errors: EmployeeFieldErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (isFormField(field) && !errors[field]) errors[field] = issue.message;
  }

  const valid: Partial<Record<EmployeeFormField, string>> = {};
  for (const field of EMPLOYEE_FORM_FIELDS) {
    if (errors[field]) continue;
    const parsed = employeeSchema.shape[field].safeParse(values[field]);
    if (parsed.success) valid[field] = parsed.data;
  }

  return { success: false, errors, valid };
}

/** What the server sends back to the form after a failed save */
export interface EmployeeFormState {
  /** Goes up on every failed save, so the form shows the values sent back */
  attempt: number;
  values?: EmployeeFormValues;
  errors: EmployeeFieldErrors;
}

export const INITIAL_EMPLOYEE_FORM_STATE: EmployeeFormState = {
  attempt: 0,
  errors: {},
};

/** "2 things need fixing before this employee can be added." */
export function errorSummary(count: number, mode: "add" | "edit"): string {
  const things = count === 1 ? "1 thing needs" : `${count} things need`;
  return mode === "add"
    ? `${things} fixing before this employee can be added.`
    : `${things} fixing before these changes can be saved.`;
}
