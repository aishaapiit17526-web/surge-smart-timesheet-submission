"use client";

import Link from "next/link";
import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { InfoIcon } from "@/components/layout/icons";
import { BUTTON_STYLES } from "@/components/ui/button";
import { fieldClass, Select } from "@/components/ui/field";
import type { SystemRole } from "@/generated/prisma/enums";
import {
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  ROLE_LABELS,
} from "@/lib/employees";
import {
  EMPLOYEE_FORM_FIELDS,
  errorSummary,
  INITIAL_EMPLOYEE_FORM_STATE,
  type EmployeeFormField,
  type EmployeeFormState,
  type EmployeeFormValues,
} from "@/lib/validation/employee";

interface EmployeeFormProps {
  mode: "add" | "edit";
  action: (
    state: EmployeeFormState,
    formData: FormData,
  ) => Promise<EmployeeFormState>;
  initialValues: EmployeeFormValues;
  departments: { id: string; name: string }[];
  roleOptions: SystemRole[];
  /** Edit only: the email of a linked Microsoft account, to warn before it changes */
  linkedEmail?: string | null;
  /** Edit only: HR is editing their own profile */
  isSelf?: boolean;
  className?: string;
}

/**
 * The Add employee and Edit employee form. The server checks everything;
 * when something's wrong it sends back the errors and what was typed, and
 * the form shows them, keeping every value.
 */
export function EmployeeForm({ action, ...props }: EmployeeFormProps) {
  const [state, formAction, pending] = useActionState(
    action,
    INITIAL_EMPLOYEE_FORM_STATE,
  );

  // A new key after each failed save redraws the fields with the values the
  // server sent back. (React would otherwise reset them to the originals.)
  return (
    <FormBody
      key={state.attempt}
      {...props}
      state={state}
      formAction={formAction}
      pending={pending}
    />
  );
}

function FormBody({
  mode,
  initialValues,
  departments,
  roleOptions,
  linkedEmail,
  isSelf = false,
  className = "",
  state,
  formAction,
  pending,
}: Omit<EmployeeFormProps, "action"> & {
  state: EmployeeFormState;
  formAction: (formData: FormData) => void;
  pending: boolean;
}) {
  const id = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const values = state.values ?? initialValues;
  const errors = state.errors;
  const errorCount = Object.keys(errors).length;

  const [email, setEmail] = useState(values.email);
  const emailWillChange =
    Boolean(linkedEmail) &&
    email.trim().toLowerCase() !== linkedEmail?.toLowerCase();

  // After a failed save, move focus to the first field that needs fixing
  useEffect(() => {
    const first = EMPLOYEE_FORM_FIELDS.find((field) => errors[field]);
    if (!first || !formRef.current) return;
    const target =
      first === "employmentType"
        ? formRef.current.querySelector<HTMLElement>(
            'input[name="employmentType"]:checked, input[name="employmentType"]',
          )
        : document.getElementById(`${id}-${first}`);
    target?.focus();
  }, [errors, id]);

  const field = (name: EmployeeFormField) => ({
    id: `${id}-${name}`,
    name,
    defaultValue: values[name],
    error: errors[name],
  });

  return (
    <section
      className={`glass desktop:px-7 desktop:py-[26px] rounded-[22px] px-5 py-6 ${className}`}
    >
      <form
        ref={formRef}
        action={formAction}
        noValidate
        className="flex flex-col gap-[22px]"
      >
        {errorCount > 0 && (
          <div
            role="alert"
            className="bg-danger-bg text-ink flex items-start gap-3 rounded-[14px] px-4 py-3.5"
          >
            <span className="text-brand flex">
              <InfoIcon />
            </span>
            <p className="m-0 text-sm leading-normal">
              <span className="font-medium">
                {errorSummary(errorCount, mode)}
              </span>{" "}
              Nothing has been saved yet.
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-[18px]">
          <TextField
            {...field("fullName")}
            label="Full name"
            autoComplete="off"
            className="flex-[1_1_300px]"
          />
          <TextField
            {...field("employeeNo")}
            label="Employee number"
            hint={
              mode === "add"
                ? "Auto-generated. Edit only if needed."
                : undefined
            }
            autoComplete="off"
            className="flex-[0_1_220px]"
            inputClassName="tabular-nums"
          />
        </div>

        <div className="flex flex-wrap gap-[18px]">
          <TextField
            {...field("email")}
            type="email"
            label="Work email"
            hint={
              mode === "add"
                ? "Must be the same email they use to sign in with Microsoft."
                : undefined
            }
            autoComplete="off"
            onChange={setEmail}
            warning={
              emailWillChange ? (
                <EmailChangeWarning
                  oldEmail={linkedEmail ?? ""}
                  isSelf={isSelf}
                />
              ) : undefined
            }
            className="flex-[1_1_300px]"
          />
          <TextField
            {...field("jobTitle")}
            label="Job title"
            autoComplete="off"
            className="flex-[1_1_300px]"
          />
        </div>

        <div className="flex flex-wrap gap-[18px]">
          <SelectField
            {...field("departmentId")}
            label="Department"
            className="flex-[1_1_300px]"
          >
            <option value="" disabled>
              Choose a department
            </option>
            {departments.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            {...field("systemRole")}
            label="System role"
            className="flex-[1_1_300px]"
          >
            {roleOptions.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </SelectField>
        </div>

        <div className="border-row-line flex flex-col gap-3.5 border-t pt-5">
          <h2 className="font-heading text-ink m-0 text-[17px] font-semibold">
            Employment
          </h2>
          <EmploymentTypeControl
            id={`${id}-employmentType`}
            defaultValue={values.employmentType}
            error={errors.employmentType}
          />
        </div>

        <div className="border-row-line flex flex-wrap justify-end gap-2.5 border-t pt-[18px]">
          <Link href="/hr/employees" className={BUTTON_STYLES.secondary}>
            Cancel
          </Link>
          <button
            type="submit"
            disabled={pending}
            className={BUTTON_STYLES.primary}
          >
            {mode === "add" ? "Add employee" : "Save changes"}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Shown as soon as the email of someone who has signed in is changed */
function EmailChangeWarning({
  oldEmail,
  isSelf,
}: {
  oldEmail: string;
  isSelf: boolean;
}) {
  const account = <span className="font-medium wrap-anywhere">{oldEmail}</span>;

  return isSelf ? (
    <>
      You sign in with the Microsoft account {account}. After you save, you will
      be signed out and can only sign in with a Microsoft account that uses the
      new email.
    </>
  ) : (
    <>
      They sign in with the Microsoft account {account}. After you save, they
      will no longer be able to sign in with it, only with a Microsoft account
      that uses the new email.
    </>
  );
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

interface FieldProps {
  id: string;
  name: EmployeeFormField;
  label: string;
  defaultValue: string;
  error?: string;
  hint?: string;
  /** Shown under the field, e.g. the email-change warning */
  warning?: ReactNode;
  className?: string;
}

/** ids for aria-describedby: the error replaces the hint, as in the design */
function describedBy(
  id: string,
  field: Pick<FieldProps, "error" | "hint" | "warning">,
) {
  const ids = [
    field.error ? `${id}-error` : field.hint ? `${id}-hint` : null,
    field.warning ? `${id}-warning` : null,
  ].filter(Boolean);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function FieldShell({
  id,
  label,
  error,
  hint,
  warning,
  className = "",
  children,
}: Omit<FieldProps, "name" | "defaultValue"> & { children: ReactNode }) {
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-ink text-[13px] font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-sub m-0 text-xs leading-[1.45]">
            {hint}
          </p>
        )
      )}
      {warning && (
        <p
          id={`${id}-warning`}
          role="status"
          className="bg-chip text-body m-0 flex items-start gap-2 rounded-[10px] px-3 py-2.5 text-xs leading-[1.45]"
        >
          <span className="text-brand mt-px flex">
            <InfoIcon size={14} />
          </span>
          <span>{warning}</span>
        </p>
      )}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p
      id={id}
      className="text-danger m-0 flex items-start gap-1.5 text-xs leading-[1.45] font-medium"
    >
      <span className="mt-px flex">
        <InfoIcon size={14} />
      </span>
      {children}
    </p>
  );
}

function TextField({
  type = "text",
  autoComplete,
  inputClassName = "",
  onChange,
  ...props
}: FieldProps & {
  type?: "text" | "email";
  autoComplete?: string;
  inputClassName?: string;
  onChange?: (value: string) => void;
}) {
  const { id, name, defaultValue, error } = props;
  return (
    <FieldShell {...props}>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={defaultValue}
        autoComplete={autoComplete}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, props)}
        onChange={onChange && ((event) => onChange(event.target.value))}
        className={`${fieldClass(Boolean(error))} ${inputClassName}`}
      />
    </FieldShell>
  );
}

function SelectField({
  children,
  ...props
}: FieldProps & { children: ReactNode }) {
  const { id, name, defaultValue, error } = props;
  return (
    <FieldShell {...props}>
      <Select
        id={id}
        name={name}
        defaultValue={defaultValue}
        required
        invalid={Boolean(error)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, props)}
      >
        {children}
      </Select>
    </FieldShell>
  );
}

/**
 * Full-time / Part-time / Contract as a segmented control. Built from real
 * radio buttons, so arrow keys move between the options and it works
 * without JavaScript.
 */
function EmploymentTypeControl({
  id,
  defaultValue,
  error,
}: {
  id: string;
  defaultValue: string;
  error?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span id={`${id}-label`} className="text-ink text-[13px] font-medium">
        Employment type
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-describedby={error ? `${id}-error` : undefined}
        className="bg-chip flex gap-1 rounded-[14px] p-1"
      >
        {EMPLOYMENT_TYPES.map((type) => (
          <label key={type} className="flex min-w-0 flex-1">
            <input
              type="radio"
              name="employmentType"
              value={type}
              defaultChecked={defaultValue === type}
              className="peer sr-only"
            />
            <span className="text-body peer-checked:bg-nav-active-bg peer-checked:text-nav-active-text peer-checked:shadow-segment peer-focus-visible:outline-focus flex h-11 w-full cursor-pointer items-center justify-center rounded-[10px] px-4 text-center text-sm peer-checked:font-medium peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">
              {EMPLOYMENT_TYPE_LABELS[type]}
            </span>
          </label>
        ))}
      </div>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}
