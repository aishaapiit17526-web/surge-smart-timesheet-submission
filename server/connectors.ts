import { Prisma } from "@/generated/prisma/client";
import type { RequestStatus, SystemRole } from "@/generated/prisma/enums";
import {
  ALREADY_HANDLED_ERROR,
  ALREADY_PENDING_ERROR,
  canReviewConnectorRequests,
  CONNECTOR_AUDIT_ACTIONS,
  describeRequest,
  getConnectionsAccess,
  getConnectionState,
  getNewRequestError,
  pickLatestPerConnector,
  PROJECT_CONNECTORS,
  REQUEST_NOT_FOUND_ERROR,
  type ConnectionState,
  type ProjectConnector,
} from "@/lib/connectors";
import { PROJECT_AUDIT_ENTITY, type ProjectViewer } from "@/lib/project-team";
import { prisma } from "@/lib/prisma";
import type {
  ConnectorFormResult,
  RequestAccessInput,
} from "@/lib/validation/connectors";

/*
 * Database code for connector requests (F5 and F6).
 *
 * Every change re-checks, inside its own transaction, that the person making
 * it may do so (the project's own PM to ask, an IT admin to approve or
 * reject), and writes an audit log entry in the same transaction. Nothing
 * here trusts what the page showed. No tokens or credentials are stored.
 */

const PROJECT_NOT_FOUND =
  "This project couldn't be found. Refresh the page and try again.";
const NOT_PROJECT_MANAGER =
  "Only this project's project manager can request access.";
const NOT_IT_ADMIN = "Only IT admins can approve or reject requests.";

/** Only Jira and GitHub requests belong to a project's Connections */
const PROJECT_CONNECTOR_FILTER = {
  connector: { in: [...PROJECT_CONNECTORS] },
} satisfies Prisma.ConnectorRequestWhereInput;

const LATEST_SELECT = {
  connector: true,
  status: true,
  target: true,
  createdAt: true,
  decidedAt: true,
  rejectionReason: true,
  decidedBy: { select: { fullName: true } },
} satisfies Prisma.ConnectorRequestSelect;

type LatestRow = Prisma.ConnectorRequestGetPayload<{
  select: typeof LATEST_SELECT;
}>;

function toState(row: LatestRow | null | undefined): ConnectionState {
  return getConnectionState(
    row
      ? {
          status: row.status,
          target: row.target,
          createdAt: row.createdAt,
          decidedAt: row.decidedAt,
          decidedByName: row.decidedBy?.fullName ?? null,
          rejectionReason: row.rejectionReason,
        }
      : null,
  );
}

function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

// ---------------------------------------------------------------------------
// A project's Connections tab (F5)
// ---------------------------------------------------------------------------

export interface ProjectConnections {
  states: Record<ProjectConnector, ConnectionState>;
  /** The latest target asked for each tool, to fill in "Request again" */
  lastTargets: Partial<Record<ProjectConnector, string>>;
  /** The project's own record of its repository, if one was set */
  githubRepo: string | null;
}

/** Each tool's state, from the project's latest request for it */
export async function getProjectConnections(
  projectId: string,
): Promise<ProjectConnections> {
  const [requests, project] = await Promise.all([
    prisma.connectorRequest.findMany({
      where: { projectId, ...PROJECT_CONNECTOR_FILTER },
      orderBy: { createdAt: "desc" },
      select: LATEST_SELECT,
    }),
    prisma.project.findUnique({
      where: { id: projectId },
      select: { githubRepo: true },
    }),
  ]);

  const latest = pickLatestPerConnector(requests);
  return {
    states: { JIRA: toState(latest.JIRA), GITHUB: toState(latest.GITHUB) },
    lastTargets: {
      JIRA: latest.JIRA?.target,
      GITHUB: latest.GITHUB?.target,
    },
    githubRepo: project?.githubRepo ?? null,
  };
}

/**
 * The project's own PM only: asks IT for read-only access. Refused while a
 * request for the same tool is waiting, or once it is approved.
 */
export async function createConnectorRequest(
  viewer: ProjectViewer,
  input: RequestAccessInput,
): Promise<ConnectorFormResult> {
  const { projectId, connector, target, reason } = input;

  try {
    return await prisma.$transaction(
      async (tx): Promise<ConnectorFormResult> => {
        const project = await tx.project.findUnique({
          where: { id: projectId },
          select: { id: true, name: true, departmentId: true, managerId: true },
        });
        if (!project) return { ok: false, error: PROJECT_NOT_FOUND };
        if (!getConnectionsAccess(viewer, project).canRequest) {
          return { ok: false, error: NOT_PROJECT_MANAGER };
        }

        const waiting = await tx.connectorRequest.findFirst({
          where: { projectId, connector, status: "PENDING" },
          select: { id: true },
        });
        if (waiting) {
          return { ok: false, error: ALREADY_PENDING_ERROR(connector) };
        }

        const latest = await tx.connectorRequest.findFirst({
          where: { projectId, connector },
          orderBy: { createdAt: "desc" },
          select: LATEST_SELECT,
        });
        const blocked = getNewRequestError(connector, toState(latest));
        if (blocked) return { ok: false, error: blocked };

        const request = await tx.connectorRequest.create({
          data: {
            projectId,
            connector,
            target,
            reason,
            // A project request is for the PM who asks for it
            employeeId: viewer.id,
            requestedById: viewer.id,
          },
          select: { id: true },
        });

        await tx.auditLog.create({
          data: {
            actorId: viewer.id,
            action: CONNECTOR_AUDIT_ACTIONS.requested,
            entityType: PROJECT_AUDIT_ENTITY,
            entityId: project.id,
            details: {
              requestId: request.id,
              projectName: project.name,
              connector,
              target,
              reason,
            },
          },
        });

        return { ok: true };
      },
    );
  } catch (error) {
    // Two requests for the same tool at the same moment: the database's
    // "one waiting request per tool" index refused the second one
    if (isUniqueConflict(error)) {
      return { ok: false, error: ALREADY_PENDING_ERROR(connector) };
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Admin > Connector requests (F6)
// ---------------------------------------------------------------------------

export interface ConnectorRequestRow {
  id: string;
  connector: ProjectConnector;
  target: string;
  reason: string;
  status: RequestStatus;
  createdAt: Date;
  decidedAt: Date | null;
  rejectionReason: string | null;
  projectName: string;
  requestedByName: string;
  decidedByName: string | null;
}

/** Pending: oldest first, so nothing waits too long. The others: newest first. */
export async function listConnectorRequests(
  status: RequestStatus,
): Promise<ConnectorRequestRow[]> {
  const rows = await prisma.connectorRequest.findMany({
    where: { status, ...PROJECT_CONNECTOR_FILTER },
    orderBy:
      status === "PENDING"
        ? [{ createdAt: "asc" }]
        : [{ decidedAt: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      connector: true,
      target: true,
      reason: true,
      status: true,
      createdAt: true,
      decidedAt: true,
      rejectionReason: true,
      project: { select: { name: true } },
      requestedBy: { select: { fullName: true } },
      decidedBy: { select: { fullName: true } },
    },
  });

  return rows.map((row) => ({
    id: row.id,
    // The filter above keeps only Jira and GitHub
    connector: row.connector as ProjectConnector,
    target: row.target,
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    rejectionReason: row.rejectionReason,
    projectName: row.project.name,
    requestedByName: row.requestedBy.fullName,
    decidedByName: row.decidedBy?.fullName ?? null,
  }));
}

/** How many requests are pending, approved and rejected (the tab counts) */
export async function countConnectorRequests(): Promise<
  Record<RequestStatus, number>
> {
  const groups = await prisma.connectorRequest.groupBy({
    by: ["status"],
    where: PROJECT_CONNECTOR_FILTER,
    _count: { _all: true },
  });

  const counts: Record<RequestStatus, number> = {
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
  };
  for (const group of groups) counts[group.status] = group._count._all;
  return counts;
}

/** The red badge on the IT admin's "Connector requests" menu item */
export async function countPendingConnectorRequests(): Promise<number> {
  return prisma.connectorRequest.count({
    where: { status: "PENDING", ...PROJECT_CONNECTOR_FILTER },
  });
}

export type ReviewResult =
  | { ok: true; projectId: string; message: string }
  | { ok: false; error: string; projectId?: string };

interface Reviewer {
  id: string;
  systemRole: SystemRole;
}

/** IT admins only: approves a request that is still pending */
export function approveConnectorRequest(
  reviewer: Reviewer,
  requestId: string,
): Promise<ReviewResult> {
  return decide(reviewer, requestId, { status: "APPROVED" });
}

/** IT admins only: rejects a request that is still pending, with a reason */
export function rejectConnectorRequest(
  reviewer: Reviewer,
  requestId: string,
  reason: string,
): Promise<ReviewResult> {
  return decide(reviewer, requestId, { status: "REJECTED", reason });
}

async function decide(
  reviewer: Reviewer,
  requestId: string,
  decision: { status: "APPROVED" } | { status: "REJECTED"; reason: string },
): Promise<ReviewResult> {
  if (!canReviewConnectorRequests(reviewer.systemRole)) {
    return { ok: false, error: NOT_IT_ADMIN };
  }

  return prisma.$transaction(async (tx): Promise<ReviewResult> => {
    const rejectionReason =
      decision.status === "REJECTED" ? decision.reason : null;

    // Only while it is still pending, so two IT admins (or two clicks) can't
    // both handle it
    const updated = await tx.connectorRequest.updateMany({
      where: { id: requestId, status: "PENDING" },
      data: {
        status: decision.status,
        decidedById: reviewer.id,
        decidedAt: new Date(),
        rejectionReason,
      },
    });

    const request = await tx.connectorRequest.findUnique({
      where: { id: requestId },
      select: {
        connector: true,
        target: true,
        projectId: true,
        project: { select: { name: true } },
      },
    });
    if (!request) return { ok: false, error: REQUEST_NOT_FOUND_ERROR };
    if (updated.count === 0) {
      return {
        ok: false,
        error: ALREADY_HANDLED_ERROR,
        projectId: request.projectId,
      };
    }

    const connector = request.connector as ProjectConnector;
    await tx.auditLog.create({
      data: {
        actorId: reviewer.id,
        action:
          decision.status === "APPROVED"
            ? CONNECTOR_AUDIT_ACTIONS.approved
            : CONNECTOR_AUDIT_ACTIONS.rejected,
        entityType: PROJECT_AUDIT_ENTITY,
        entityId: request.projectId,
        details: {
          requestId,
          projectName: request.project.name,
          connector,
          target: request.target,
          ...(rejectionReason ? { rejectionReason } : {}),
        },
      },
    });

    const what = `${describeRequest(connector, request.target)} for ${request.project.name}`;
    return {
      ok: true,
      projectId: request.projectId,
      message:
        decision.status === "APPROVED"
          ? `Approved ${what}.`
          : `Rejected ${what}. The project manager can see your reason.`,
    };
  });
}
