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
  ClockIcon,
  ConnectorIcon,
  CrossIcon,
  ShieldIcon,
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
import { fieldClass } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import {
  ACCESS_LINES,
  CONNECTOR_LABELS,
  getReasonError,
  getTargetError,
  isProjectConnector,
  normalizeTarget,
  PROJECT_CONNECTORS,
  REASON_MAX,
  TARGET_FIELDS,
  type ConnectionState,
  type ProjectConnector,
} from "@/lib/connectors";
import type {
  ConnectorFormResult,
  RequestAccessField,
} from "@/lib/validation/connectors";
import { requestAccessAction } from "./actions";

/** One card, worked out on the server (dates already in words) */
export interface ConnectorCardData {
  connector: ProjectConnector;
  kind: ConnectionState["kind"];
  /** Under the name: "No repository connected", "Project EDU · read-only" */
  subtitle: string;
  /** A sentence under the header, e.g. "Requested today, 10:14", or null */
  note: string | null;
  /** IT's reason, shown in full on a rejected card */
  rejectionReason: string | null;
  /** Filled in when the dialog opens: the last target asked, or the project's own */
  suggestedTarget: string;
}

const NETWORK_ERROR =
  "The request couldn't be sent. Check your connection and try again.";

/** A request can be sent while nothing is connected, or after a rejection */
function canSendNew(card: ConnectorCardData): boolean {
  return card.kind === "none" || card.kind === "rejected";
}

/**
 * The Jira and GitHub cards (docs/design/f5-f6-connectors 1 and 5), and
 * the Request access dialog (2). Only the project's PM gets the buttons;
 * the Department Head sees the same cards read-only.
 */
export function ConnectionsPanel({
  projectId,
  projectName,
  cards,
  canRequest,
}: {
  projectId: string;
  projectName: string;
  cards: ConnectorCardData[];
  canRequest: boolean;
}) {
  const id = useId();
  const [dialogFor, setDialogFor] = useState<ProjectConnector | null>(null);
  const [announcement, setAnnouncement] = useState("");

  function handleSent(connector: ProjectConnector) {
    setDialogFor(null);
    setAnnouncement(
      `${CONNECTOR_LABELS[connector]} request sent. IT will review it.`,
    );
    // The button that opened the dialog is gone (the card now shows
    // "Waiting for IT"), so focus goes to that card's heading instead
    requestAnimationFrame(() =>
      document.getElementById(`${id}-${connector}`)?.focus(),
    );
  }

  return (
    <>
      <div className="flex flex-wrap gap-4">
        {cards.map((card) => (
          <ConnectorCard
            key={card.connector}
            card={card}
            headingId={`${id}-${card.connector}`}
            onRequest={
              canRequest && canSendNew(card)
                ? () => {
                    setAnnouncement("");
                    setDialogFor(card.connector);
                  }
                : undefined
            }
          />
        ))}
      </div>

      <p className="text-sub m-0 flex items-start gap-2 text-[13px] leading-normal">
        <span className="mt-px flex">
          <ShieldIcon size={15} />
        </span>
        Connections are read-only. IT reviews every request before the app can
        read the project&apos;s data.
      </p>

      <p role="status" className="sr-only">
        {announcement}
      </p>

      {canRequest && (
        <RequestAccessDialog
          projectId={projectId}
          projectName={projectName}
          cards={cards}
          openFor={dialogFor}
          onClose={() => setDialogFor(null)}
          onSent={handleSent}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// A card
// ---------------------------------------------------------------------------

function ConnectorCard({
  card,
  headingId,
  onRequest,
}: {
  card: ConnectorCardData;
  headingId: string;
  onRequest?: () => void;
}) {
  const label = CONNECTOR_LABELS[card.connector];

  return (
    <section
      aria-labelledby={headingId}
      className="glass flex min-w-0 flex-[1_1_380px] flex-col gap-3.5 rounded-[22px] px-6 py-[22px]"
    >
      {/* On a narrow screen the pill moves under the name, so a long
          repository name isn't squeezed */}
      <div className="flex flex-wrap items-start gap-3.5">
        <span className="bg-chip text-ink flex size-11 flex-none items-center justify-center rounded-[12px]">
          <ConnectorIcon connector={card.connector} />
        </span>
        <div className="flex min-w-0 flex-[1_1_10rem] flex-col gap-1">
          <h2
            id={headingId}
            tabIndex={-1}
            className="font-heading text-ink focus-ring m-0 self-start rounded text-lg leading-tight font-semibold"
          >
            {label}
          </h2>
          <p className="text-sub m-0 text-sm wrap-break-word">
            {card.subtitle}
          </p>
        </div>
        <StatePill kind={card.kind} />
      </div>

      {card.note && (
        <p className="text-sub m-0 text-[13px] leading-normal">{card.note}</p>
      )}

      {card.kind === "rejected" && card.rejectionReason && (
        <p className="bg-chip text-body m-0 rounded-[12px] px-3.5 py-3 text-[13px] leading-[1.55] wrap-break-word whitespace-pre-line">
          <span className="font-medium">Reason from IT:</span>{" "}
          {card.rejectionReason}
        </p>
      )}

      {onRequest && (
        <div className="border-row-line mt-auto flex justify-end gap-2.5 border-t pt-3.5">
          <button
            type="button"
            onClick={onRequest}
            className={BUTTON_STYLES.primary}
          >
            {card.kind === "rejected" ? "Request again" : "Request access"}
            <span className="sr-only"> for {label}</span>
          </button>
        </div>
      )}
    </section>
  );
}

const PILL =
  "inline-flex flex-none items-center gap-1.5 rounded-full px-[11px] py-1 text-[13px] whitespace-nowrap";

function StatePill({ kind }: { kind: ConnectorCardData["kind"] }) {
  switch (kind) {
    case "none":
      return <span className={`${PILL} bg-chip text-sub`}>Not connected</span>;
    case "pending":
      return (
        <span className={`${PILL} bg-chip text-body font-medium`}>
          <ClockIcon />
          Waiting for IT
        </span>
      );
    case "approved":
      return (
        <span
          className={`${PILL} bg-status-active-bg text-status-active-text font-medium`}
        >
          <ShieldIcon />
          Approved
        </span>
      );
    case "rejected":
      return (
        <span className={`${PILL} bg-danger-bg text-danger font-medium`}>
          <CrossIcon size={14} />
          Rejected
        </span>
      );
  }
}

// ---------------------------------------------------------------------------
// The Request access dialog
// ---------------------------------------------------------------------------

function RequestAccessDialog({
  openFor,
  onClose,
  ...props
}: {
  projectId: string;
  projectName: string;
  cards: ConnectorCardData[];
  openFor: ProjectConnector | null;
  onClose: () => void;
  onSent: (connector: ProjectConnector) => void;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const targetRef = useRef<HTMLInputElement>(null);

  return (
    <Modal
      open={openFor !== null}
      onClose={onClose}
      labelledBy={titleId}
      describedBy={subtitleId}
      initialFocus={targetRef}
      className="w-[540px]"
    >
      {openFor && (
        <RequestAccessForm
          {...props}
          initialConnector={openFor}
          titleId={titleId}
          subtitleId={subtitleId}
          targetRef={targetRef}
          onCancel={onClose}
        />
      )}
    </Modal>
  );
}

function RequestAccessForm({
  projectId,
  projectName,
  cards,
  initialConnector,
  titleId,
  subtitleId,
  targetRef,
  onCancel,
  onSent,
}: {
  projectId: string;
  projectName: string;
  cards: ConnectorCardData[];
  initialConnector: ProjectConnector;
  titleId: string;
  subtitleId: string;
  targetRef: RefObject<HTMLInputElement | null>;
  onCancel: () => void;
  onSent: (connector: ProjectConnector) => void;
}) {
  const id = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const cardFor = (connector: ProjectConnector) =>
    cards.find((card) => card.connector === connector);

  const [connector, setConnector] = useState(initialConnector);
  const [target, setTarget] = useState(
    cardFor(initialConnector)?.suggestedTarget ?? "",
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<
    Partial<Record<RequestAccessField, string>>
  >({});
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const label = CONNECTOR_LABELS[connector];
  const targetField = TARGET_FIELDS[connector];

  // A tool that is waiting for IT or already connected can't be picked
  const connectorOptions = PROJECT_CONNECTORS.map((value) => {
    const card = cardFor(value);
    const blocked = card ? !canSendNew(card) : false;
    const why = card?.kind === "pending" ? "waiting for IT" : "connected";
    return {
      value,
      label: blocked
        ? `${CONNECTOR_LABELS[value]} (${why})`
        : CONNECTOR_LABELS[value],
      disabled: blocked,
    };
  });

  function changeConnector(value: string) {
    if (!isProjectConnector(value) || value === connector) return;
    setConnector(value);
    setTarget(cardFor(value)?.suggestedTarget ?? "");
    setErrors((current) => ({ reason: current.reason }));
    setError("");
  }

  function focusFirstError(found: Partial<Record<RequestAccessField, string>>) {
    if (found.target) targetRef.current?.focus();
    else if (found.reason) reasonRef.current?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    // The same checks the server makes, so mistakes show straight away
    const cleanTarget = normalizeTarget(connector, target);
    const cleanReason = reason.trim();
    const found: Partial<Record<RequestAccessField, string>> = {};
    const targetError = getTargetError(connector, cleanTarget);
    const reasonError = getReasonError(cleanReason, "request");
    if (targetError) found.target = targetError;
    if (reasonError) found.reason = reasonError;

    setErrors(found);
    setError("");
    if (Object.keys(found).length > 0) {
      focusFirstError(found);
      return;
    }

    startTransition(async () => {
      let result: ConnectorFormResult;
      try {
        result = await requestAccessAction({
          projectId,
          connector,
          target: cleanTarget,
          reason: cleanReason,
        });
      } catch {
        result = { ok: false, error: NETWORK_ERROR };
      }

      if (result.ok) {
        onSent(connector);
        return;
      }
      setErrors(result.errors ?? {});
      setError(result.error ?? "");
      if (result.errors) focusFirstError(result.errors);
    });
  }

  const reasonLength = [...reason.trim()].length;

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex max-h-[calc(100dvh-32px)] flex-col gap-[18px] overflow-y-auto p-6"
    >
      <DialogHeader
        titleId={titleId}
        subtitleId={subtitleId}
        title={`Request ${label} access`}
        subtitle="IT will review this request."
        onClose={onCancel}
      />

      <div className="flex flex-col gap-3.5">
        <FormField id={`${id}-connector`} label="Connector">
          <Select
            id={`${id}-connector`}
            options={connectorOptions}
            value={connector}
            onValueChange={changeConnector}
            disabled={pending}
          />
        </FormField>

        <FormField
          id={`${id}-target`}
          label={targetField.label}
          hint={targetField.hint}
          error={errors.target}
        >
          <input
            ref={targetRef}
            id={`${id}-target`}
            type="text"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder={targetField.placeholder}
            autoComplete="off"
            autoCapitalize={connector === "JIRA" ? "characters" : "none"}
            spellCheck={false}
            required
            aria-invalid={errors.target ? true : undefined}
            aria-describedby={describedBy(`${id}-target`, {
              error: errors.target,
              hint: targetField.hint,
            })}
            className={fieldClass(Boolean(errors.target))}
          />
        </FormField>

        <SummaryRows
          rows={[
            { label: "Project", value: projectName },
            { label: "Access", value: ACCESS_LINES[connector] },
          ]}
        />

        <FormField
          id={`${id}-reason`}
          label="Why does the team need it?"
          error={errors.reason}
          counter={`${reasonLength}/${REASON_MAX}`}
        >
          <textarea
            ref={reasonRef}
            id={`${id}-reason`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            required
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={describedBy(`${id}-reason`, {
              error: errors.reason,
            })}
            className={textareaClass(Boolean(errors.reason))}
          />
        </FormField>
      </div>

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
          {pending ? "Sending…" : "Send request"}
        </button>
      </div>
    </form>
  );
}
