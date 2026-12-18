"use client";

import * as RadixSelect from "@radix-ui/react-select";
import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  TickIcon,
} from "@/components/layout/icons";

/*
 * The app's dropdown (docs/design/f2-employees, f3-f4-project-teams). The
 * closed box looks like our text boxes (fieldClass in ./field); the open
 * list uses the near-solid popover surface, so it matches light and dark
 * mode instead of the browser's own list. Radix Select does the keyboard
 * use, type-ahead and placing the list (it flips up near the bottom of the
 * screen, and opens on top of everything so no panel cuts it off).
 *
 * Forms: with a `name`, the value is sent with the form exactly like a
 * native <select>. Use `defaultValue` on its own (the form keeps track), or
 * `value` with `onValueChange` (you keep track).
 */

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  options: readonly SelectOption[];
  /** The chosen value, when the parent keeps track of it */
  value?: string;
  /** The value to start with, when the form keeps track of it */
  defaultValue?: string;
  /** Called with the new value as soon as an option is picked */
  onValueChange?: (value: string) => void;
  /** Sent with the form under this name, like a native <select> */
  name?: string;
  /** Grey text shown while nothing is chosen. It is not an option. */
  placeholder?: string;
  /** Lets a <label htmlFor> point at the dropdown */
  id?: string;
  /** Red border. Pass aria-invalid too when it's an error message. */
  invalid?: boolean;
  disabled?: boolean;
  required?: boolean;
  /** "sm" lines up with the calendar's smaller fields */
  size?: "md" | "sm";
  /** "pill" matches the round buttons of the calendar toolbar */
  shape?: "box" | "pill";
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  /** Classes for the outer box, e.g. its width */
  className?: string;
}

// Radix uses "" to mean "nothing chosen", so an option whose value really
// is "" (e.g. "All departments") goes by this stand-in inside the list.
// The form and onValueChange still get "".
const EMPTY_OPTION = "__empty__";

/** The closed box: the same look as fieldClass() for text boxes */
function triggerClass({
  invalid,
  size,
  shape,
}: Pick<SelectProps, "invalid" | "size" | "shape">): string {
  return [
    "focus-ring flex w-full min-w-0 cursor-pointer items-center gap-2 border bg-field-bg text-left text-sm text-body",
    // "Choose a department" and the like are grey, like a placeholder
    "data-placeholder:text-sub",
    "disabled:cursor-not-allowed disabled:opacity-55",
    size === "sm" ? "h-9 px-2.5" : "h-11 px-3.5",
    shape === "pill" ? "rounded-full" : "rounded-[12px]",
    invalid ? "border-brand" : "border-field-border",
  ].join(" ");
}

const ITEM_CLASS =
  "relative flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-[10px] px-3 text-sm text-body outline-none select-none data-disabled:cursor-not-allowed data-disabled:text-sub data-highlighted:bg-chip data-[state=checked]:font-medium";

const SCROLL_BUTTON_CLASS =
  "flex h-6 shrink-0 cursor-default items-center justify-center text-sub";

export function Select({
  options,
  value,
  defaultValue = "",
  onValueChange,
  name,
  placeholder,
  id,
  invalid = false,
  disabled = false,
  required = false,
  size = "md",
  shape = "box",
  className = "",
  ...aria
}: SelectProps) {
  const isControlled = value !== undefined;
  const [ownValue, setOwnValue] = useState(defaultValue);
  const current = isControlled ? value : ownValue;

  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  // Where the open list goes: the page, or the pop-up <dialog> it's in
  // (the page behind a modal dialog can't be clicked)
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const hasEmptyOption = options.some((option) => option.value === "");
  const toList = (v: string) => (v === "" && hasEmptyOption ? EMPTY_OPTION : v);
  const selected = options.find((option) => option.value === current);

  function handleOpenChange(next: boolean) {
    if (next) setContainer(triggerRef.current?.closest("dialog") ?? null);
    openRef.current = next;
    setOpen(next);
  }

  // A click on the box that arrives after its list opened (letting go of
  // Space, or a very quick mouse click) would pull focus back from the list
  // to the box, so the arrow keys stop working. The list is open: skip it.
  function handleTriggerClick(event: MouseEvent<HTMLButtonElement>) {
    if (openRef.current) event.preventDefault();
  }

  function handleValueChange(listValue: string) {
    const next = listValue === EMPTY_OPTION ? "" : listValue;
    // Like a native <select>, the form already has the new value when
    // onValueChange runs (e.g. new FormData(form) inside it sees it)
    if (!isControlled) flushSync(() => setOwnValue(next));
    onValueChange?.(next);
  }

  // Escape closes the list (Radix does that); stop it there, so it doesn't
  // also close the dialog or panel the dropdown is in
  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") event.stopPropagation();
  }

  return (
    <div className={`relative min-w-0 ${className}`}>
      <RadixSelect.Root
        value={toList(current)}
        onValueChange={handleValueChange}
        open={open}
        onOpenChange={handleOpenChange}
        disabled={disabled}
        required={required}
      >
        <RadixSelect.Trigger
          ref={triggerRef}
          id={id}
          {...aria}
          onClick={handleTriggerClick}
          className={triggerClass({ invalid, size, shape })}
        >
          <span className="min-w-0 flex-1 truncate">
            <RadixSelect.Value placeholder={placeholder}>
              {selected?.label}
            </RadixSelect.Value>
          </span>
          <RadixSelect.Icon className="text-sub flex flex-none">
            <ChevronDownIcon />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>

        <RadixSelect.Portal container={container}>
          <RadixSelect.Content
            position="popper"
            sideOffset={6}
            collisionPadding={12}
            onKeyDown={handleListKeyDown}
            className="popover-surface text-body motion-safe:animate-popover-in z-100 flex max-h-[min(var(--radix-select-content-available-height),20rem)] w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin) flex-col overflow-hidden rounded-[14px]"
          >
            <RadixSelect.ScrollUpButton className={SCROLL_BUTTON_CLASS}>
              <ChevronUpIcon />
            </RadixSelect.ScrollUpButton>
            <RadixSelect.Viewport className="p-1.5">
              {options.map((option) => (
                <RadixSelect.Item
                  key={option.value}
                  value={toList(option.value)}
                  disabled={option.disabled}
                  textValue={option.label}
                  className={ITEM_CLASS}
                >
                  <RadixSelect.ItemText className="min-w-0 flex-1 truncate">
                    {option.label}
                  </RadixSelect.ItemText>
                  <RadixSelect.ItemIndicator className="text-ink ml-auto flex flex-none">
                    <TickIcon size={16} strokeWidth={2} />
                  </RadixSelect.ItemIndicator>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
            <RadixSelect.ScrollDownButton className={SCROLL_BUTTON_CLASS}>
              <ChevronDownIcon />
            </RadixSelect.ScrollDownButton>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>

      {/* What the form sends. A disabled dropdown sends nothing, like a
          native one. */}
      {name && (
        <input type="hidden" name={name} value={current} disabled={disabled} />
      )}
    </div>
  );
}
