// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { Activity, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyGitHub } from "@/app/(app)/admin/connector-requests/company-github";
import { CompanyJira } from "@/app/(app)/admin/connector-requests/company-jira";
import EmployeesPage from "@/app/(app)/hr/employees/page";
import { showToast } from "@/components/ui/toast";
import { getEmployee } from "@/server/employees";

vi.mock("@/components/ui/toast", () => ({ showToast: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
// The real ones need the database or the connected company's keys
vi.mock("@/lib/permissions", () => ({ requireRole: vi.fn() }));
vi.mock("@/server/employees", () => ({
  getEmployee: vi.fn(),
  listDepartments: async () => [],
  listEmployees: async () => [],
}));
vi.mock("@/app/(app)/hr/employees/employee-filters", () => ({
  EmployeeFilters: () => null,
}));
vi.mock("@/app/(app)/hr/employees/employee-table", () => ({
  EmployeeTable: () => null,
}));
vi.mock("@/lib/connectors/jira", () => ({
  getCompanyJiraAccount: async () => null,
  isJiraConfigured: () => true,
}));
vi.mock("@/lib/connectors/github", () => ({
  getCompanyGitHubAccount: async () => null,
  isGitHubConfigured: () => true,
}));
vi.mock("@/app/(app)/admin/connector-requests/company-jira-actions", () => ({
  disconnectCompanyJira: vi.fn(),
}));
vi.mock("@/app/(app)/admin/connector-requests/company-github-actions", () => ({
  disconnectCompanyGitHub: vi.fn(),
  findCompanyGitHub: vi.fn(),
}));

const texts = () =>
  vi.mocked(showToast).mock.calls.map(([toast]) => toast.text);
const address = () => window.location.pathname + window.location.search;

/** Opens an address: the page reads its values on the server */
async function open(url: string) {
  window.history.replaceState(null, "", url);
  const params = Object.fromEntries(new URL(window.location.href).searchParams);
  let page: ReactNode;
  if (url.startsWith("/hr/employees")) {
    page = await EmployeesPage({
      params: Promise.resolve({}),
      searchParams: Promise.resolve(params),
    });
  } else {
    page = (
      <>
        {await CompanyJira({ result: params.jira })}
        {await CompanyGitHub({ result: params.github })}
      </>
    );
  }
  const view = render(<Activity mode="visible">{page}</Activity>);
  await act(async () => {
    vi.runAllTimers();
  });
  return { ...view, page };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(getEmployee).mockImplementation(async (id) =>
    id === "kasun"
      ? ({ fullName: "Kasun Perera", employeeNo: "SG-0042" } as Awaited<
          ReturnType<typeof getEmployee>
        >)
      : null,
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("a success in the address", () => {
  it.each([
    [
      "/hr/employees?q=ka&added=kasun&status=active",
      "Kasun Perera (SG-0042) added",
      "/hr/employees?q=ka&status=active",
    ],
    ["/hr/employees?saved=kasun", "Changes saved", "/hr/employees"],
    [
      "/admin/connector-requests?status=approved&jira=connected",
      "Company Jira connected",
      "/admin/connector-requests?status=approved",
    ],
    [
      "/admin/connector-requests?github=connected&status=pending",
      "Company GitHub connected",
      "/admin/connector-requests?status=pending",
    ],
    [
      "/admin/connector-requests?github=updated&jira=cancelled",
      "GitHub repositories updated",
      "/admin/connector-requests?jira=cancelled",
    ],
  ])("%s shows a toast and is taken out", async (url, text, after) => {
    await open(url);
    expect(texts()).toEqual([text]);
    expect(address()).toBe(after);
  });

  it("isn't shown again after a refresh or on coming back", async () => {
    const { rerender, unmount, page } = await open(
      "/hr/employees?saved=kasun&q=ka",
    );
    expect(texts()).toHaveLength(1);

    // Another page is opened, then this one again
    rerender(<Activity mode="hidden">{page}</Activity>);
    rerender(<Activity mode="visible">{page}</Activity>);
    await act(async () => {
      vi.runAllTimers();
    });
    unmount();
    await open(address());
    expect(texts()).toHaveLength(1);
  });

  it("is ignored for an employee who doesn't exist", async () => {
    await open("/hr/employees?added=nobody");
    expect(texts()).toEqual([]);
  });
});

describe("a problem in the address", () => {
  it.each([
    ["jira=cancelled", "Jira wasn't connected: you cancelled."],
    ["jira=failed", "Jira couldn't be connected. Please try again."],
    ["github=failed", "GitHub couldn't be connected. Please try again."],
  ])("%s keeps its box", async (value, text) => {
    await open(`/admin/connector-requests?${value}`);
    expect(screen.getByRole("status").textContent).toBe(text);
    expect(texts()).toEqual([]);
    expect(address()).toBe(`/admin/connector-requests?${value}`);
  });
});
