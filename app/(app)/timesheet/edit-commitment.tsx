"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError, api, type Detail, type Scopes } from "@/components/calendar/api";
import { CommitmentForm } from "@/components/calendar/CommitmentForm";
import "@/components/calendar/calendar.css";

/**
 * The calendar's own "Edit commitment" form, opened from My timesheet. The
 * calendar's API checks who may change what, the same as on the Calendar page.
 */
export function EditCommitment({
  commitmentId,
  onClose,
  onSaved,
  onFailed,
}: {
  commitmentId: string;
  onClose: () => void;
  onSaved: () => void;
  /** It can't be opened, and why */
  onFailed: (message: string) => void;
}) {
  const [loaded, setLoaded] = useState<{ detail: Detail; scopes: Scopes } | null>(null);
  const failed = useRef(onFailed);
  useEffect(() => {
    failed.current = onFailed;
  });

  useEffect(() => {
    let current = true;
    Promise.all([
      api<Detail>(`/commitments/${encodeURIComponent(commitmentId)}`),
      api<Scopes>("/scopes"),
    ])
      .then(([detail, scopes]) => {
        if (!current) return;
        if (detail.permissions.canManage) setLoaded({ detail, scopes });
        else failed.current("Only its organiser can change this commitment.");
      })
      .catch((error) => {
        if (!current) return;
        failed.current(
          error instanceof ApiError
            ? error.message
            : "This commitment couldn't be opened. Check your connection and try again.",
        );
      });
    return () => {
      current = false;
    };
  }, [commitmentId]);

  if (!loaded) return null;
  // Outside the page's glass panels, which would hold a fixed dialog in them
  return createPortal(
    <div className="sc sc-layer">
      <CommitmentForm
        scopes={loaded.scopes}
        editing={loaded.detail}
        onClose={onClose}
        onSaved={onSaved}
      />
    </div>,
    document.body,
  );
}
