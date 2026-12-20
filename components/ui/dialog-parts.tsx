import type { ReactNode } from "react";
import { CrossIcon, InfoIcon } from "@/components/layout/icons";
import { fieldClass } from "@/components/ui/field";

/*
 * Pieces shared by the form dialogs in docs/design/f5-f6-connectors (2 and
 * 4): the title with a round close button, label/value summary rows, and a
 * field with its hint or error underneath (the F2 error style).
 */

export function DialogHeader({
  titleId,
  subtitleId,
  title,
  subtitle,
  onClose,
}: {
  titleId: string;
  subtitleId: string;
  title: string;
  subtitle: string;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2
          id={titleId}
          className="font-heading text-ink m-0 text-[22px] leading-tight font-semibold"
        >
          {title}
        </h2>
        <p
          id={subtitleId}
          className="text-sub m-0 mt-1 text-[13px] leading-normal"
        >
          {subtitle}
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="focus-ring bg-chip text-body flex size-11 flex-none items-center justify-center rounded-full"
      >
        <CrossIcon size={17} />
      </button>
    </div>
  );
}

/** Label on the left, value on the right, a thin line above each row */
export function SummaryRows({
  rows,
}: {
  rows: readonly { label: string; value: ReactNode }[];
}) {
  return (
    <dl className="m-0 flex flex-col">
      {rows.map((row) => (
        <div
          key={row.label}
          className="border-row-line flex justify-between gap-3 border-t py-2.5 text-sm"
        >
          <dt className="text-sub flex-none">{row.label}</dt>
          <dd className="text-ink m-0 min-w-0 text-right font-medium wrap-break-word">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** What a field's input should point at with aria-describedby */
export function describedBy(
  id: string,
  { error, hint }: { error?: string; hint?: string },
): string | undefined {
  if (error) return `${id}-error`;
  return hint ? `${id}-hint` : undefined;
}

/** A text box several lines tall, in the same style as fieldClass() */
export function textareaClass(invalid = false): string {
  return fieldClass(invalid).replace(
    "h-11",
    "min-h-24 resize-y py-3 leading-normal",
  );
}

/**
 * A label, the field, then its error (or else its hint) and an optional
 * character count. Give the input `id` and
 * aria-describedby={describedBy(id, { error, hint })}.
 */
export function FormField({
  id,
  label,
  hint,
  error,
  counter,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  /** e.g. "42/500", on the right under the field */
  counter?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-ink text-[13px] font-medium">
        {label}
      </label>
      {children}
      {(error || hint || counter) && (
        <div className="flex items-start justify-between gap-3">
          {error ? (
            <p
              id={`${id}-error`}
              className="text-danger m-0 flex items-start gap-1.5 text-xs leading-[1.45] font-medium"
            >
              <span className="mt-px flex">
                <InfoIcon size={14} />
              </span>
              {error}
            </p>
          ) : hint ? (
            <p
              id={`${id}-hint`}
              className="text-sub m-0 text-xs leading-[1.45]"
            >
              {hint}
            </p>
          ) : (
            <span />
          )}
          {counter && (
            // Visual only: a reason that is too short or too long gets an error
            <span
              aria-hidden="true"
              className="text-sub flex-none text-xs leading-[1.45] tabular-nums"
            >
              {counter}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** An error about the whole form, above its buttons */
export function FormError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="text-danger m-0 flex items-start gap-1.5 text-[13px] leading-[1.45] font-medium"
    >
      <span className="mt-px flex">
        <InfoIcon size={15} />
      </span>
      {children}
    </p>
  );
}
