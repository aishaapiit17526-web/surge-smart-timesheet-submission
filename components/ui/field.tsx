/*
 * Text box style from docs/design/f2-employees. An invalid field gets a red
 * border (its message is shown below it by the form). Dropdowns use
 * <Select> from ./select, which has the same closed look.
 */

export function fieldClass(invalid = false): string {
  return `focus-ring h-11 w-full min-w-0 rounded-[12px] border bg-field-bg px-3.5 text-sm text-body placeholder:text-sub ${
    invalid ? "border-brand" : "border-field-border"
  }`;
}
