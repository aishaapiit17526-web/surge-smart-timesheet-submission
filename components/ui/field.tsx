import type { ComponentProps } from "react";
import { ChevronDownIcon } from "@/components/layout/icons";

/*
 * Text box and dropdown styles from docs/design/f2-employees. An invalid
 * field gets a red border (its message is shown below it by the form).
 */

export function fieldClass(invalid = false): string {
  return `focus-ring h-11 w-full min-w-0 rounded-[12px] border bg-field-bg px-3.5 text-sm text-body placeholder:text-sub ${
    invalid ? "border-brand" : "border-field-border"
  }`;
}

/** A native dropdown with the design's chevron */
export function Select({
  invalid = false,
  className = "",
  children,
  ...props
}: ComponentProps<"select"> & { invalid?: boolean }) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <select
        {...props}
        className={`${fieldClass(invalid)} cursor-pointer appearance-none pr-10`}
      >
        {children}
      </select>
      <span className="text-sub pointer-events-none absolute top-1/2 right-3.5 flex -translate-y-1/2">
        <ChevronDownIcon />
      </span>
    </div>
  );
}
