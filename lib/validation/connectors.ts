import { z } from "zod";
import {
  getReasonError,
  getTargetError,
  normalizeTarget,
  PROJECT_CONNECTORS,
} from "@/lib/connectors";

/*
 * Checks what the Request access and Reject dialogs send to the server. The
 * rules themselves (who may ask, one waiting request per tool, a request
 * can only be handled once) are checked by server/connectors.ts against the
 * database.
 */

const BAD_REQUEST = "Something went wrong. Refresh the page and try again.";

const id = z
  .string({ error: BAD_REQUEST })
  .trim()
  .min(1, BAD_REQUEST)
  .max(64, BAD_REQUEST);

const text = z.string({ error: BAD_REQUEST }).max(5000, BAD_REQUEST);

export const requestAccessSchema = z
  .object({
    projectId: id,
    connector: z.enum(PROJECT_CONNECTORS, { error: BAD_REQUEST }),
    target: text,
    reason: text,
  })
  .transform((input) => ({
    ...input,
    target: normalizeTarget(input.connector, input.target),
    reason: input.reason.trim(),
  }))
  .superRefine((input, ctx) => {
    const targetError = getTargetError(input.connector, input.target);
    if (targetError) {
      ctx.addIssue({ code: "custom", path: ["target"], message: targetError });
    }
    const reasonError = getReasonError(input.reason, "request");
    if (reasonError) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: reasonError });
    }
  });

export const reviewRequestSchema = z.object({ requestId: id });

export const rejectRequestSchema = z
  .object({ requestId: id, reason: text })
  .transform((input) => ({ ...input, reason: input.reason.trim() }))
  .superRefine((input, ctx) => {
    const reasonError = getReasonError(input.reason, "rejection");
    if (reasonError) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: reasonError });
    }
  });

export type RequestAccessInput = z.infer<typeof requestAccessSchema>;
export type RejectRequestInput = z.infer<typeof rejectRequestSchema>;

/** The fields a dialog can show an error under */
export type RequestAccessField = "target" | "reason";

/**
 * What an action sends back: done, or the problems. `errors` go under their
 * fields; `error` is for anything else (shown above the buttons).
 */
export type ConnectorFormResult =
  | { ok: true }
  | {
      ok: false;
      errors?: Partial<Record<RequestAccessField, string>>;
      error?: string;
    };

/** One message per field (the first problem found), or a general error */
export function toFormErrors(error: z.ZodError): ConnectorFormResult {
  const errors: Partial<Record<RequestAccessField, string>> = {};
  for (const issue of error.issues) {
    const field = issue.path[0];
    if ((field === "target" || field === "reason") && !errors[field]) {
      errors[field] = issue.message;
    }
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors }
    : { ok: false, error: error.issues[0]?.message ?? BAD_REQUEST };
}
