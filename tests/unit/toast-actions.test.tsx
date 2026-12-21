// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approveRequestAction } from "@/app/(app)/admin/connector-requests/actions";
import {
  RequestList,
  type RequestCardData,
} from "@/app/(app)/admin/connector-requests/request-list";
import { approveReview } from "@/app/(app)/approvals/actions";
import { ReviewScreen } from "@/app/(app)/approvals/[timesheetId]/review-screen";
import { DeactivatePanel } from "@/app/(app)/hr/employees/[id]/deactivate-panel";
import { showToast } from "@/components/ui/toast";
import type {
  MyStep,
  ReviewDetail,
} from "@/server/timesheet-approvals/queries";

vi.mock("@/components/ui/toast", () => ({ showToast: vi.fn() }));
// The real actions need the database
vi.mock("@/app/(app)/admin/connector-requests/actions", () => ({
  approveRequestAction: vi.fn(),
  rejectRequestAction: vi.fn(),
}));
vi.mock("@/app/(app)/approvals/actions", () => ({
  approveReview: vi.fn(),
  requestReviewChanges: vi.fn(),
}));

const texts = () =>
  vi.mocked(showToast).mock.calls.map(([toast]) => toast.text);

async function click(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name, hidden: true }));
  });
}

beforeEach(() => {
  // Not in jsdom
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a connector request", () => {
  const card: RequestCardData = {
    id: "request-1",
    connector: "GITHUB",
    title: "GitHub · surge-demo/fitpulse",
    projectName: "FitPulse Member App",
    requestedByName: "Kasun Perera",
    requestedLabel: "Today, 10:14",
    reason: "To see our commits",
    status: "PENDING",
    decision: null,
    rejectionReason: null,
  };
  const list = <RequestList heading="Requests" cards={[card]} emptyText="" />;

  it("says it was approved", async () => {
    vi.mocked(approveRequestAction).mockResolvedValue({ ok: true });
    render(list);
    await click("Approve");
    expect(texts()).toEqual(["GitHub approved for FitPulse Member App"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows only the error when it fails", async () => {
    const error = "This request was already handled.";
    vi.mocked(approveRequestAction).mockResolvedValue({ ok: false, error });
    render(list);
    await click("Approve");
    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(texts()).toEqual([]);
  });
});

describe("an employee's access", () => {
  const panel = (isActive: boolean, error: string | null) => (
    <DeactivatePanel
      name="Kasun Perera"
      isActive={isActive}
      isSelf={false}
      action={async () => ({ error })}
    />
  );

  it("says who was deactivated or reactivated", async () => {
    const { unmount } = render(panel(true, null));
    await click("Deactivate employee");
    expect(texts()).toEqual([]);
    await click("Yes, deactivate");
    unmount();
    render(panel(false, null));
    await click("Reactivate employee");
    expect(texts()).toEqual([
      "Kasun Perera deactivated",
      "Kasun Perera reactivated",
    ]);
  });

  it("shows only the error when it fails", async () => {
    render(panel(false, "Kasun's department is closed."));
    await click("Reactivate employee");
    expect(screen.getByRole("alert").textContent).toContain("closed");
    expect(texts()).toEqual([]);
  });
});

describe("an approved review", () => {
  const step = (kind: MyStep["kind"], scope: string): MyStep => ({
    id: scope,
    version: 1,
    kind,
    scope,
    status: "PENDING",
    entryIds: [],
  });
  const PROJECT = step("PROJECT", "FitPulse Member App");
  const INTERNAL = step("INTERNAL", "Internal work");

  async function approve(
    actionable: MyStep[],
    result: Awaited<ReturnType<typeof approveReview>>,
  ) {
    vi.mocked(approveReview).mockResolvedValue(result);
    const detail: ReviewDetail = {
      timesheetId: "timesheet-1",
      weekStart: "2026-12-14",
      weekLabel: "14 – 20 Dec 2026",
      submissionVersion: 1,
      resubmitted: false,
      submittedAt: null,
      employee: {
        name: "Kasun Perera",
        employeeNo: "SG-0042",
        jobTitle: "Engineer",
        department: "Engineering",
      },
      status: "PENDING_REVIEW",
      statusLabel: "Pending approval",
      tone: "neutral",
      view: "partial",
      isFinalReviewer: false,
      actionable,
      completesOnApprove: false,
      blockedReason: null,
      days: [],
      entries: [],
      projects: null,
      totals: { reviewed: 0, all: 0, reported: 0, weeklyTarget: 40 },
      steps: [],
      warnings: [],
      history: [],
    };
    render(<ReviewScreen detail={detail} />);
    await click(
      actionable.some((item) => item.kind === "FINAL")
        ? "Approve final review"
        : actionable.length > 1
          ? `Approve all ${actionable.length}`
          : "Approve project hours",
    );
    await click("Approve");
  }

  it.each([
    [[PROJECT], "FitPulse Member App hours approved"],
    [[INTERNAL], "Internal work approved"],
    [[step("FINAL", "Whole week (final review)")], "Final review approved"],
    [
      [step("EXCEPTION", "HR policy exception")],
      "HR policy exception approved",
    ],
    [[PROJECT, INTERNAL], "2 reviews approved"],
  ])("says what was approved (%#)", async (steps, text) => {
    await approve(steps, { ok: true, finalized: false });
    expect(texts()).toEqual([text]);
  });

  it("only says Approved when that finishes the week", async () => {
    await approve([PROJECT], { ok: true, finalized: true });
    expect(texts()).toEqual(["Approved"]);
  });

  it("shows only the error when it fails", async () => {
    await approve([PROJECT], { ok: false, error: "This week was recalled." });
    expect(screen.getByRole("alert").textContent).toBe(
      "This week was recalled.",
    );
    expect(texts()).toEqual([]);
  });
});
