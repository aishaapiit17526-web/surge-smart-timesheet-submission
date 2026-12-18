// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Select } from "@/components/ui/select";

// jsdom has no layout, so stand in for the browser features the list uses
// to place itself and scroll to the chosen option
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(cleanup);

const DEPARTMENTS = [
  { value: "dept-design", label: "Design" },
  { value: "dept-hr", label: "Human Resources" },
  { value: "dept-tech", label: "Technology" },
];

/** Opens the dropdown from the keyboard and picks an option */
function choose(trigger: HTMLElement, label: string) {
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: label }));
}

function sent(form: HTMLFormElement, name: string) {
  return new FormData(form).get(name);
}

describe("Select in a form", () => {
  it("sends the chosen option under its name, like a native select", () => {
    render(
      <form data-testid="form">
        <label htmlFor="department">Department</label>
        <Select
          id="department"
          name="departmentId"
          placeholder="Choose a department"
          options={DEPARTMENTS}
        />
      </form>,
    );
    const form = screen.getByTestId<HTMLFormElement>("form");
    const trigger = screen.getByRole("combobox");

    // Nothing chosen yet: the placeholder shows and the form sends ""
    expect(trigger.textContent).toBe("Choose a department");
    expect(sent(form, "departmentId")).toBe("");
    // The placeholder is not something you can pick
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(
      screen.queryByRole("option", { name: "Choose a department" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Technology" }));

    expect(sent(form, "departmentId")).toBe("dept-tech");
    expect(trigger.textContent).toBe("Technology");
  });

  it("starts with the value the form had, e.g. after a failed save", () => {
    render(
      <form data-testid="form">
        <Select
          name="departmentId"
          defaultValue="dept-hr"
          options={DEPARTMENTS}
          aria-label="Department"
        />
      </form>,
    );

    expect(sent(screen.getByTestId("form"), "departmentId")).toBe("dept-hr");
    expect(screen.getByRole("combobox").textContent).toBe("Human Resources");
  });

  it("has the new value in the form when onValueChange runs", () => {
    const seen: (FormDataEntryValue | null)[] = [];
    render(
      <form data-testid="form">
        <Select
          name="department"
          defaultValue=""
          options={[{ value: "", label: "All departments" }, ...DEPARTMENTS]}
          aria-label="Department"
          onValueChange={() =>
            seen.push(sent(screen.getByTestId("form"), "department"))
          }
        />
      </form>,
    );
    const trigger = screen.getByRole("combobox");

    // An option whose value is "" is a real choice, not the placeholder
    expect(trigger.textContent).toBe("All departments");

    choose(trigger, "Design");
    choose(trigger, "All departments");

    expect(seen).toEqual(["dept-design", ""]);
    expect(trigger.textContent).toBe("All departments");
  });

  it("follows the parent's value when the parent keeps track of it", () => {
    const onChange = vi.fn();
    function Parent() {
      const [value, setValue] = useState("dept-design");
      return (
        <form data-testid="form">
          <Select
            name="departmentId"
            value={value}
            onValueChange={(next) => {
              onChange(next);
              setValue(next);
            }}
            options={DEPARTMENTS}
            aria-label="Department"
          />
        </form>
      );
    }
    render(<Parent />);

    choose(screen.getByRole("combobox"), "Human Resources");

    expect(onChange).toHaveBeenCalledWith("dept-hr");
    expect(sent(screen.getByTestId("form"), "departmentId")).toBe("dept-hr");
  });

  it("sends nothing while disabled, like a native select", () => {
    render(
      <form data-testid="form">
        <Select
          name="departmentId"
          defaultValue="dept-hr"
          disabled
          options={DEPARTMENTS}
          aria-label="Department"
        />
      </form>,
    );

    expect(sent(screen.getByTestId("form"), "departmentId")).toBeNull();
    expect(screen.getByRole("combobox")).toHaveProperty("disabled", true);
  });
});
