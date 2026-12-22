// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CommitmentForm,
  type FormSeed,
} from "@/components/calendar/CommitmentForm";
import type { Scopes } from "@/components/calendar/api";

const person = (id: string, fullName: string) => ({
  id,
  fullName,
  jobTitle: "Engineer",
  projectRole: id === "hiruni" ? "QA Lead" : null,
});
const ME = person("me", "Kasun Perera");
const HIRUNI = person("hiruni", "Hiruni Senanayake");
const IMESH = person("imesh", "Imesh Fernando");
const NADEE = person("nadee", "Nadee Silva");
const RUWAN = person("ruwan", "Ruwan Dias");
const PEOPLE: Record<string, ReturnType<typeof person>[]> = {
  edutrack: [HIRUNI, IMESH, ME, NADEE, RUWAN],
  payroll: [HIRUNI, ME, NADEE],
};
const EVERYONE = "Everyone on EduTrack";

const scopes: Scopes = {
  me: { id: "me", fullName: "Kasun Perera", jobTitle: "Project Manager" },
  viewing: [{ kind: "me", label: "My calendar" }],
  create: {
    PERSONAL: true,
    PROJECT: [
      { id: "edutrack", name: "EduTrack" },
      { id: "payroll", name: "Payroll" },
    ],
    DEPARTMENT: [],
    COMPANY: false,
  },
  workProjects: [],
  isItAdmin: false,
};

/** What the form sent when it was saved */
let saved: Record<string, unknown>[];
let onClose: ReturnType<typeof vi.fn<() => void>>;
let saveResponse: () => Response;

beforeEach(() => {
  saved = [];
  onClose = vi.fn<() => void>();
  saveResponse = () => Response.json({ id: "c1" });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input, window.location.href);
    if (url.pathname.endsWith("/people")) {
      return Response.json({
        people: PEOPLE[url.searchParams.get("scopeId")!],
      });
    }
    saved.push(JSON.parse(String(init?.body)));
    return saveResponse();
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const box = () => screen.getByRole("button", { name: /^Add to calendars of/ });
const list = () => screen.queryByRole("group", { name: "Add to calendars of" });
const tick = (name: string) =>
  within(list()!).getByRole<HTMLInputElement>("checkbox", { name });
const click = (...names: string[]) =>
  names.forEach((name) => fireEvent.click(tick(name)));
const ticked = () =>
  within(list()!)
    .getAllByRole<HTMLInputElement>("checkbox")
    .filter((input) => input.checked)
    .map((input) => input.closest("label")!.textContent);

async function openForm(seed: Partial<FormSeed> = {}) {
  render(
    <CommitmentForm
      scopes={scopes}
      seed={{
        category: "PROJECT",
        scopeId: "edutrack",
        date: "2027-01-15",
        ...seed,
      }}
      onClose={onClose}
      onSaved={() => {}}
    />,
  );
  await screen.findByRole("button", { name: /^Add to calendars of/ });
}

async function openList(seed?: Partial<FormSeed>) {
  await openForm(seed);
  fireEvent.click(box());
}

async function save() {
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saved).toHaveLength(1));
  return saved[0];
}

describe("the closed box", () => {
  it.each([
    ["nobody", [], "Choose people"],
    ["one person", ["Imesh Fernando"], "Imesh Fernando"],
    [
      "two people, in list order",
      ["Imesh Fernando", "Hiruni Senanayake"],
      "Hiruni Senanayake, Imesh Fernando",
    ],
    [
      "three people",
      ["Nadee Silva", "Imesh Fernando", "Hiruni Senanayake"],
      "Hiruni Senanayake, Imesh Fernando +1",
    ],
    ["everyone", [EVERYONE], EVERYONE],
  ])("shows %s", async (_, names, text) => {
    await openList();
    click(...names);
    fireEvent.click(box());
    expect(list()).toBeNull();
    expect(box().textContent).toBe(text);
  });

  it("says whether it is open", async () => {
    await openForm();
    expect(box().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(box());
    expect(box().getAttribute("aria-expanded")).toBe("true");
  });
});

describe("the open list", () => {
  it("has everyone first, then the others with their role as the tooltip", async () => {
    await openList();
    const rows = [...list()!.querySelectorAll("label")];
    expect(rows.map((row) => row.textContent)).toEqual([
      EVERYONE,
      "Hiruni Senanayake",
      "Imesh Fernando",
      "Nadee Silva",
      "Ruwan Dias",
    ]);
    expect(rows[1].title).toBe("QA Lead");
    expect(rows[2].title).toBe("Engineer");
  });

  it("ticks and clears every person with Everyone", async () => {
    await openList();
    click(EVERYONE);
    expect(ticked()).toHaveLength(5);
    expect(screen.getByText(/^5 participants, including you/)).toBeTruthy();
    click(EVERYONE);
    expect(ticked()).toEqual([]);
    expect(screen.getByText(/^1 participant, including you/)).toBeTruthy();
  });

  it("shows a dash on Everyone while only some are ticked", async () => {
    await openList();
    expect(tick(EVERYONE).indeterminate).toBe(false);
    click("Imesh Fernando");
    expect(tick(EVERYONE).indeterminate).toBe(true);
    expect(tick(EVERYONE).checked).toBe(false);
    click(EVERYONE);
    expect(tick(EVERYONE).indeterminate).toBe(false);
    expect(tick(EVERYONE).checked).toBe(true);
  });

  it("leaves the others ticked when one person is unticked", async () => {
    await openList();
    click(EVERYONE, "Imesh Fernando");
    expect(ticked()).toEqual([
      "Hiruni Senanayake",
      "Nadee Silva",
      "Ruwan Dias",
    ]);
    expect(tick(EVERYONE).indeterminate).toBe(true);
  });

  it("ticks Everyone with the last person", async () => {
    await openList();
    click("Hiruni Senanayake", "Imesh Fernando", "Nadee Silva");
    expect(tick(EVERYONE).checked).toBe(false);
    click("Ruwan Dias");
    expect(tick(EVERYONE).checked).toBe(true);
    expect(tick(EVERYONE).indeterminate).toBe(false);
  });

  it("keeps the people who are also in the next project", async () => {
    await openList();
    click("Hiruni Senanayake", "Imesh Fernando");
    fireEvent.keyDown(screen.getAllByRole("combobox")[0], {
      key: "ArrowDown",
    });
    fireEvent.click(screen.getByRole("option", { name: "Payroll" }));
    await waitFor(() => expect(box().textContent).toBe("Hiruni Senanayake"));
  });
});

describe("closing the list", () => {
  it("closes only the list with Escape, then the form", async () => {
    await openList();
    tick("Imesh Fernando").focus();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(box());
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes only the list with a click on the dimmed page", async () => {
    await openList();
    const page = screen.getByRole("dialog").parentElement!;
    fireEvent.mouseDown(page);
    expect(list()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(page);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes when focus moves on, and stays open inside the list", async () => {
    await openList();
    box().focus();
    tick(EVERYONE).focus();
    click("Imesh Fernando");
    expect(list()).toBeTruthy();
    screen.getByRole("checkbox", { name: "Include myself" }).focus();
    await waitFor(() => expect(list()).toBeNull());
  });

  it("doesn't submit the form with Enter in a checkbox", async () => {
    await openList();
    // false: the browser's own action, sending the form, was stopped
    expect(fireEvent.keyDown(tick(EVERYONE), { key: "Enter" })).toBe(false);
    click(EVERYONE);
    expect(saved).toEqual([]);
  });
});

describe("saving", () => {
  it("sends the people who are ticked", async () => {
    await openList();
    click("Nadee Silva", "Hiruni Senanayake");
    const sent = await save();
    expect(sent.wholeGroup).toBe(false);
    expect([...(sent.participantIds as string[])].sort()).toEqual([
      "hiruni",
      "nadee",
    ]);
    expect(sent.includeMyself).toBe(true);
  });

  it.each([
    ["Everyone", [EVERYONE]],
    [
      "the last person",
      ["Hiruni Senanayake", "Imesh Fernando", "Nadee Silva", "Ruwan Dias"],
    ],
  ])("sends the whole group after ticking %s", async (_, names) => {
    await openList();
    click(...names);
    const sent = await save();
    expect(sent.wholeGroup).toBe(true);
    expect(sent.participantIds).toEqual([]);
  });

  it("sends the others after unticking one of everyone", async () => {
    await openList();
    click(EVERYONE, "Imesh Fernando");
    const sent = await save();
    expect(sent.wholeGroup).toBe(false);
    expect(sent.participantIds).toEqual(["hiruni", "nadee", "ruwan"]);
  });

  it("starts with the person the calendar row was for", async () => {
    await openForm({ participantIds: ["nadee"] });
    expect(box().textContent).toBe("Nadee Silva");
    expect((await save()).participantIds).toEqual(["nadee"]);
  });

  it("takes the clash warning away when the people change", async () => {
    saveResponse = () =>
      Response.json(
        {
          error: "conflict",
          message: "Someone is busy.",
          canOverride: true,
          conflicts: [
            {
              employeeId: "nadee",
              employeeName: "Nadee Silva",
              label: "Busy",
              start: "2027-01-15T03:30:00.000Z",
              end: "2027-01-15T04:30:00.000Z",
            },
          ],
        },
        { status: 409 },
      );
    await openList();
    click("Nadee Silva");
    await save();
    await screen.findByRole("button", { name: "Book anyway" });
    click("Nadee Silva");
    expect(screen.queryByRole("button", { name: "Book anyway" })).toBeNull();
  });
});
