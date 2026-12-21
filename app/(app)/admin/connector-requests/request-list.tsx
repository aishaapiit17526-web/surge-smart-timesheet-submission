"use client";

import {
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type RefObject,
} from "react";
import {
  ConnectorIcon,
  InfoIcon,
  ShieldIcon,
  TickIcon,
} from "@/components/layout/icons";
import { BUTTON_STYLES } from "@/components/ui/button";
import {
  describedBy,
  DialogHeader,
  FormError,
  FormField,
  SummaryRows,
  textareaClass,
} from "@/components/ui/dialog-parts";
import { Modal } from "@/components/ui/modal";
import { showToast } from "@/components/ui/toast";
import type { RequestStatus } from "@/generated/prisma/enums";
import {
  CONNECTOR_LABELS,
  getReasonError,
  REASON_MAX,
  type ProjectConnector,
} from "@/lib/connectors";
import {
  approveRequestAction,
  rejectRequestAction,
  type ReviewActionResult,
} from "./actions";

/** One request, worked out on the server (dates already in words) */
export interface RequestCardData {
  id: string;
  connector: ProjectConnector;
  /** "GitHub · surge-demo/edutrack-web", "Jira · Project FIT" */
  title: string;
  projectName: string;
  requestedByName: string;
  /** "Today, 10:14", "Yesterday", "12 Dec" */
  requestedLabel: string;
  reason: string;
  status: RequestStatus;
  /** Approved or rejected: "Approved by Imran Hashim · Today, 10:20" */
  decision: string | null;
  rejectionReason: string | null;
}

const NETWORK_ERROR =
  "That couldn't be saved. Check your connection and try again.";

/**
 * Connector request cards (docs/design/f5-f6-connectors 3 and 6). Pending
 * ones have Reject (opens a dialog, 4) and Approve (one click).
 */
export function RequestList({
  heading,
  cards,
  emptyText,
}: {
  /** For screen readers, e.g. "Pending requests" */
  heading: string;
  cards: RequestCardData[];
  emptyText: string;
}) {
  const headingId = useId();
  const listRef = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<RequestCardData | null>(null);
  const [, startTransition] = useTransition();

  /** After a card is handled it leaves this list, so focus the list */
  function focusList() {
    requestAnimationFrame(() => listRef.current?.focus());
  }

  function approve(card: RequestCardData) {
    setError("");
    setBusyId(card.id);
    startTransition(async () => {
      let result: ReviewActionResult;
      try {
        result = await approveRequestAction(card.id);
      } catch {
        result = { ok: false, error: NETWORK_ERROR };
      }
      setBusyId(null);
      if (result.ok) {
        showToast({
          text: `${CONNECTOR_LABELS[card.connector]} approved for ${card.projectName}`,
        });
      } else setError(result.error ?? NETWORK_ERROR);
      focusList();
    });
  }

  return (
    <section
      ref={listRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex flex-col gap-3.5 rounded-[22px] outline-none"
    >
      <h2 id={headingId} className="sr-only">
        {heading}
      </h2>

      {error && (
        <p
          role="alert"
          className="bg-danger-bg text-ink m-0 flex items-start gap-2.5 rounded-[14px] px-4 py-3 text-sm"
        >
          <span className="text-brand flex">
            <InfoIcon />
          </span>
          {error}
        </p>
      )}

      {cards.length === 0 ? (
        <p className="glass text-sub m-0 rounded-[22px] px-[22px] py-8 text-center text-[15px]">
          {emptyText}
        </p>
      ) : (
        cards.map((card) => (
          <RequestCard
            key={card.id}
            card={card}
            busy={busyId === card.id}
            onApprove={() => approve(card)}
            onReject={() => {
              setError("");
              setRejecting(card);
            }}
          />
        ))
      )}

      <RejectDialog
        card={rejecting}
        onClose={() => setRejecting(null)}
        onDone={(card) => {
          setRejecting(null);
          showToast({
            text: `${CONNECTOR_LABELS[card.connector]} request rejected for ${card.projectName}`,
          });
          focusList();
        }}
      />
    </section>
  );
}

function RequestCard({
  card,
  busy,
  onApprove,
  onReject,
}: {
  card: RequestCardData;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const titleId = useId();

  return (
    <article
      aria-labelledby={titleId}
      className="glass flex flex-col gap-3.5 rounded-[22px] px-[22px] py-5"
    >
      <div className="flex flex-wrap items-start gap-3.5">
        <span className="bg-chip text-ink flex size-11 flex-none items-center justify-center rounded-[12px]">
          <ConnectorIcon connector={card.connector} />
        </span>
        <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-[3px]">
          <h3
            id={titleId}
            className="font-heading text-ink m-0 text-base font-semibold wrap-break-word"
          >
            {card.title}
          </h3>
          <p className="text-sub m-0 text-[13px]">
            {card.projectName} · requested by {card.requestedByName} ·{" "}
            {card.requestedLabel}
          </p>
        </div>

        {card.status === "PENDING" && (
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onReject}
              disabled={busy}
              aria-describedby={titleId}
              className={BUTTON_STYLES.secondary}
            >
              Reject
            </button>
            <button
              type="button"
              onClick={onApprove}
              disabled={busy}
              aria-describedby={titleId}
              className={BUTTON_STYLES.ink}
            >
              <TickIcon size={16} strokeWidth={2.2} />
              {busy ? "Approving…" : "Approve"}
            </button>
          </div>
        )}
      </div>

      <ReasonBox label="Reason" text={card.reason} />

      {card.status === "REJECTED" && card.rejectionReason && (
        <ReasonBox label="Reason for rejecting" text={card.rejectionReason} />
      )}

      <p className="text-sub m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="flex items-center gap-1.5">
          <ShieldIcon size={13} />
          Read-only access
        </span>
        {card.decision && <span>{card.decision}</span>}
      </p>
    </article>
  );
}

function ReasonBox({ label, text }: { label: string; text: string }) {
  return (
    <div className="bg-chip text-body rounded-[12px] px-3.5 py-3 text-sm leading-[1.55] wrap-break-word whitespace-pre-line">
      <span className="text-sub mb-0.5 block text-xs">{label}</span>
      {text}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reject this request?
// ---------------------------------------------------------------------------

function RejectDialog({
  card,
  onClose,
  onDone,
}: {
  card: RequestCardData | null;
  onClose: () => void;
  onDone: (card: RequestCardData) => void;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  return (
    <Modal
      open={card !== null}
      onClose={onClose}
      labelledBy={titleId}
      describedBy={subtitleId}
      initialFocus={reasonRef}
      className="w-[540px]"
    >
      {card && (
        <RejectForm
          key={card.id}
          card={card}
          titleId={titleId}
          subtitleId={subtitleId}
          reasonRef={reasonRef}
          onCancel={onClose}
          onDone={onDone}
        />
      )}
    </Modal>
  );
}

function RejectForm({
  card,
  titleId,
  subtitleId,
  reasonRef,
  onCancel,
  onDone,
}: {
  card: RequestCardData;
  titleId: string;
  subtitleId: string;
  reasonRef: RefObject<HTMLTextAreaElement | null>;
  onCancel: () => void;
  onDone: (card: RequestCardData) => void;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const hint =
    "The project manager will see your reason and can request again.";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const clean = reason.trim();
    const problem = getReasonError(clean, "rejection");
    setReasonError(problem ?? "");
    setError("");
    if (problem) {
      reasonRef.current?.focus();
      return;
    }

    startTransition(async () => {
      let result: ReviewActionResult;
      try {
        result = await rejectRequestAction(card.id, clean);
      } catch {
        result = { ok: false, error: NETWORK_ERROR };
      }

      if (result.ok) {
        onDone(card);
      } else if (result.reasonError) {
        setReasonError(result.reasonError);
        reasonRef.current?.focus();
      } else {
        setError(result.error ?? NETWORK_ERROR);
      }
    });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex max-h-[calc(100dvh-32px)] flex-col gap-[18px] overflow-y-auto p-6"
    >
      <DialogHeader
        titleId={titleId}
        subtitleId={subtitleId}
        title="Reject this request?"
        subtitle="The project manager will see your reason and can request again."
        onClose={onCancel}
      />

      <SummaryRows
        rows={[
          { label: "Request", value: card.title },
          { label: "Project", value: card.projectName },
          { label: "Requested by", value: card.requestedByName },
        ]}
      />

      <FormField
        id={`${id}-reason`}
        label="Reason for rejecting (required)"
        hint={hint}
        error={reasonError || undefined}
        counter={`${[...reason.trim()].length}/${REASON_MAX}`}
      >
        <textarea
          ref={reasonRef}
          id={`${id}-reason`}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={4}
          required
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={describedBy(`${id}-reason`, {
            error: reasonError || undefined,
            hint,
          })}
          className={textareaClass(Boolean(reasonError))}
        />
      </FormField>

      {error && <FormError>{error}</FormError>}

      <div className="border-row-line flex flex-wrap justify-end gap-2.5 border-t pt-4">
        <button
          type="button"
          onClick={onCancel}
          className={BUTTON_STYLES.secondary}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={pending}
          className={BUTTON_STYLES.primary}
        >
          {pending ? "Rejecting…" : "Reject request"}
        </button>
      </div>
    </form>
  );
}
