import type {
  ConnectorType,
  RequestStatus,
  SystemRole,
} from "@/generated/prisma/enums";
import { COMPANY_TIME_ZONE } from "@/lib/employees";
import { formatAddedDate, type ProjectViewer } from "@/lib/project-team";

/*
 * Rules and wording for connector requests (F5: a project's PM asks IT for
 * read-only access to the project's Jira project or GitHub repository; F6:
 * IT approves or rejects it). Plain functions with no database access, so
 * the server, the pages and the tests all use the same rules.
 *
 * A project's connection for a tool is its latest request for that tool:
 * approved means connected. No tokens are stored; real access comes in F7.
 */

// ---------------------------------------------------------------------------
// The tools a project can connect
// ---------------------------------------------------------------------------

/** Outlook is per person (Settings), so it is never requested for a project */
export const PROJECT_CONNECTORS = [
  "JIRA",
  "GITHUB",
] as const satisfies readonly ConnectorType[];

export type ProjectConnector = (typeof PROJECT_CONNECTORS)[number];

export function isProjectConnector(value: string): value is ProjectConnector {
  return (PROJECT_CONNECTORS as readonly string[]).includes(value);
}

export const CONNECTOR_LABELS: Record<ProjectConnector, string> = {
  JIRA: "Jira",
  GITHUB: "GitHub",
};

/** The target field in the Request access dialog */
export const TARGET_FIELDS: Record<
  ProjectConnector,
  { label: string; hint: string; placeholder: string }
> = {
  JIRA: {
    label: "Jira project key",
    hint: "The short code before each ticket number, e.g. EDU in EDU-142.",
    placeholder: "EDU",
  },
  GITHUB: {
    label: "Repository",
    hint: "The organisation and repository name, as in its GitHub address.",
    placeholder: "organisation/repository",
  },
};

/** What the app may read once IT approves */
export const ACCESS_LINES: Record<ProjectConnector, string> = {
  JIRA: "Read-only: issues and worklogs",
  GITHUB: "Read-only: pull requests and commits",
};

/** A card's subtitle while nothing is connected or requested */
export const NOT_CONNECTED_TEXT: Record<ProjectConnector, string> = {
  JIRA: "No Jira project connected",
  GITHUB: "No repository connected",
};

/** Why to connect it, on a card that isn't connected yet */
export const CONNECT_PURPOSE: Record<ProjectConnector, string> = {
  JIRA: "Connect the project's Jira project so tickets can be added to the team's timesheets.",
  GITHUB:
    "Connect the project's repository so pull requests can be added to the team's timesheets.",
};

/** "Project EDU" for Jira, "owner/repo" for GitHub */
export function describeTarget(
  connector: ProjectConnector,
  target: string,
): string {
  return connector === "JIRA" ? `Project ${target}` : target;
}

/** "GitHub · surge-demo/edutrack-web", "Jira · Project FIT" */
export function describeRequest(
  connector: ProjectConnector,
  target: string,
): string {
  return `${CONNECTOR_LABELS[connector]} · ${describeTarget(connector, target)}`;
}

// ---------------------------------------------------------------------------
// The target: a Jira project key or a GitHub repository
// ---------------------------------------------------------------------------

/** 2 to 10 capital letters or digits, starting with a letter: "EDU", "FIT2" */
const JIRA_KEY = /^[A-Z][A-Z0-9]{1,9}$/;

/** GitHub account names: letters, digits and single hyphens, up to 39 */
const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** GitHub repository names: letters, digits, ".", "_" and "-", up to 100 */
const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/;

export const TARGET_ERRORS = {
  jiraMissing: "Enter the Jira project key, for example EDU.",
  jiraInvalid:
    "A Jira project key is 2 to 10 capital letters or digits, starting with a letter, for example EDU.",
  githubMissing:
    "Enter the repository as organisation/repository, for example surge-demo/edutrack-web.",
  githubInvalid:
    "Enter the organisation and repository name with a / between them, for example surge-demo/edutrack-web.",
} as const;

/**
 * Tidies what was typed: Jira keys in capitals; for GitHub, a pasted
 * address such as https://github.com/owner/repo.git becomes owner/repo.
 */
export function normalizeTarget(
  connector: ProjectConnector,
  value: string,
): string {
  const trimmed = value.trim();
  if (connector === "JIRA") return trimmed.toUpperCase();

  return trimmed
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
}

/** Why `target` (already normalized) isn't usable, or null when it is */
export function getTargetError(
  connector: ProjectConnector,
  target: string,
): string | null {
  if (connector === "JIRA") {
    if (target === "") return TARGET_ERRORS.jiraMissing;
    return JIRA_KEY.test(target) ? null : TARGET_ERRORS.jiraInvalid;
  }

  if (target === "") return TARGET_ERRORS.githubMissing;
  const parts = target.split("/");
  if (parts.length !== 2) return TARGET_ERRORS.githubInvalid;
  const [owner, repo] = parts;
  const validRepo = GITHUB_REPO.test(repo) && repo !== "." && repo !== "..";
  return GITHUB_OWNER.test(owner) && validRepo
    ? null
    : TARGET_ERRORS.githubInvalid;
}

// ---------------------------------------------------------------------------
// Reasons: why the team needs it, and why IT rejected it
// ---------------------------------------------------------------------------

export const REASON_MIN = 10;
export const REASON_MAX = 500;

export const REASON_ERRORS = {
  requestMissing: "Tell IT why the team needs it.",
  requestShort: `Write at least ${REASON_MIN} characters so IT understands why the team needs it.`,
  rejectionMissing: "Tell the project manager why this request is rejected.",
  rejectionShort: `Write at least ${REASON_MIN} characters so the project manager knows what to change.`,
  tooLong: `Keep it to ${REASON_MAX} characters or fewer.`,
} as const;

/**
 * Why a reason (already trimmed) can't be used, or null. `kind` picks the
 * wording: the PM's reason for asking, or IT's reason for rejecting.
 */
export function getReasonError(
  reason: string,
  kind: "request" | "rejection",
): string | null {
  const length = [...reason].length;
  if (length === 0) {
    return kind === "request"
      ? REASON_ERRORS.requestMissing
      : REASON_ERRORS.rejectionMissing;
  }
  if (length < REASON_MIN) {
    return kind === "request"
      ? REASON_ERRORS.requestShort
      : REASON_ERRORS.rejectionShort;
  }
  return length > REASON_MAX ? REASON_ERRORS.tooLong : null;
}

// ---------------------------------------------------------------------------
// Who can do what
// ---------------------------------------------------------------------------

export interface ConnectionsAccess {
  /** The Connections tab is shown and its data is sent */
  canView: boolean;
  /** "Request access" and "Request again" */
  canRequest: boolean;
}

/**
 * The project's own PM can see the Connections tab and request access. The
 * Department Head of the project's department sees it read-only. Everyone
 * else, team members included, gets nothing.
 */
export function getConnectionsAccess(
  viewer: ProjectViewer,
  project: { departmentId: string; managerId: string },
): ConnectionsAccess {
  const isManager = viewer.id === project.managerId;
  const isHead =
    viewer.ledDepartmentId !== null &&
    viewer.ledDepartmentId === project.departmentId;

  return { canView: isManager || isHead, canRequest: isManager };
}

/** Only IT admins see the requests and approve or reject them */
export function canReviewConnectorRequests(role: SystemRole): boolean {
  return role === "IT_ADMIN";
}

// ---------------------------------------------------------------------------
// A project's connection, from its latest request for each tool
// ---------------------------------------------------------------------------

export interface LatestRequest {
  status: RequestStatus;
  target: string;
  createdAt: Date;
  decidedAt: Date | null;
  decidedByName: string | null;
  rejectionReason: string | null;
}

export type ConnectionState =
  | { kind: "none" }
  | { kind: "pending"; target: string; requestedAt: Date }
  | {
      kind: "approved";
      target: string;
      decidedAt: Date | null;
      decidedByName: string | null;
    }
  | {
      kind: "rejected";
      target: string;
      rejectionReason: string;
      decidedAt: Date | null;
      decidedByName: string | null;
    };

/** Not connected, waiting for IT, approved or rejected */
export function getConnectionState(
  latest: LatestRequest | null,
): ConnectionState {
  if (!latest) return { kind: "none" };

  switch (latest.status) {
    case "PENDING":
      return {
        kind: "pending",
        target: latest.target,
        requestedAt: latest.createdAt,
      };
    case "APPROVED":
      return {
        kind: "approved",
        target: latest.target,
        decidedAt: latest.decidedAt,
        decidedByName: latest.decidedByName,
      };
    case "REJECTED":
      return {
        kind: "rejected",
        target: latest.target,
        rejectionReason: latest.rejectionReason ?? "",
        decidedAt: latest.decidedAt,
        decidedByName: latest.decidedByName,
      };
  }
}

/** The newest request for each tool (requests in any order) */
export function pickLatestPerConnector<
  T extends { connector: ConnectorType; createdAt: Date },
>(requests: readonly T[]): Partial<Record<ProjectConnector, T>> {
  const latest: Partial<Record<ProjectConnector, T>> = {};
  for (const request of requests) {
    if (!isProjectConnector(request.connector)) continue;
    const current = latest[request.connector];
    if (!current || request.createdAt > current.createdAt) {
      latest[request.connector] = request;
    }
  }
  return latest;
}

export const ALREADY_PENDING_ERROR = (connector: ProjectConnector) =>
  `A ${CONNECTOR_LABELS[connector]} request for this project is already waiting for IT. You can send a new one after IT answers it.`;

export const ALREADY_APPROVED_ERROR = (connector: ProjectConnector) =>
  `${CONNECTOR_LABELS[connector]} is already connected for this project.`;

/**
 * Why a new request for `connector` can't be sent now, or null. Only when
 * nothing is connected yet, or IT rejected the last request.
 */
export function getNewRequestError(
  connector: ProjectConnector,
  state: ConnectionState,
): string | null {
  if (state.kind === "pending") return ALREADY_PENDING_ERROR(connector);
  if (state.kind === "approved") return ALREADY_APPROVED_ERROR(connector);
  return null;
}

// ---------------------------------------------------------------------------
// The IT admin's list
// ---------------------------------------------------------------------------

export const STATUS_TABS = [
  { status: "PENDING", slug: "pending", label: "Pending" },
  { status: "APPROVED", slug: "approved", label: "Approved" },
  { status: "REJECTED", slug: "rejected", label: "Rejected" },
] as const satisfies readonly {
  status: RequestStatus;
  slug: string;
  label: string;
}[];

/** ?status=approved -> APPROVED. Anything else shows Pending. */
export function parseStatusParam(value: unknown): RequestStatus {
  const slug = Array.isArray(value) ? value[0] : value;
  return STATUS_TABS.find((tab) => tab.slug === slug)?.status ?? "PENDING";
}

export const EMPTY_LIST_TEXT: Record<RequestStatus, string> = {
  PENDING:
    "No requests waiting. New requests from project managers will appear here.",
  APPROVED: "Nothing here yet.",
  REJECTED: "Nothing here yet.",
};

export const ALREADY_HANDLED_ERROR = "This request was already handled.";
export const REQUEST_NOT_FOUND_ERROR =
  "This request couldn't be found. Refresh the page to see the latest requests.";

// ---------------------------------------------------------------------------
// Audit log (on the project, like the F3/F4 team changes)
// ---------------------------------------------------------------------------

export const CONNECTOR_AUDIT_ACTIONS = {
  requested: "CONNECTOR_REQUESTED",
  approved: "CONNECTOR_APPROVED",
  rejected: "CONNECTOR_REJECTED",
} as const;

// ---------------------------------------------------------------------------
// Dates, in the company's time zone
// ---------------------------------------------------------------------------

function clockTime(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: COMPANY_TIME_ZONE,
  }).format(date);
}

/** "Today, 10:14", "Yesterday", "12 Dec" or "12 Dec 2025" */
export function formatRequestTime(date: Date, now: Date = new Date()): string {
  const day = formatAddedDate(date, now);
  return day === "Today" ? `Today, ${clockTime(date)}` : day;
}

/** For a sentence: "today, 10:14", "yesterday" or "on 12 Dec" */
export function formatRequestPhrase(
  date: Date,
  now: Date = new Date(),
): string {
  const label = formatRequestTime(date, now);
  if (label.startsWith("Today") || label === "Yesterday") {
    return label.charAt(0).toLowerCase() + label.slice(1);
  }
  return `on ${label}`;
}
