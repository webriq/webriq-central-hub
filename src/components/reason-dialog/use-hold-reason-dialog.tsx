"use client";

import { useRef, useState, type ReactNode } from "react";
import { HOLD_NOTE_MIN, HOLD_REASONS, HOLD_REASON_LABEL, type HoldReason } from "@/lib/desk/hold";
import { ReasonDialog, type ReasonOption } from "./reason-dialog";

// Task 533 (D12, UI requirements 1-4) — the "Why is this ticket on hold?" prompt, the first user of the shared ReasonDialog.
// `open(ctx)` shows it; nothing is saved until the user confirms (`ctx.onSubmit` does the PATCH and returns an error or null).

const DESCRIPTION: Record<HoldReason, string> = {
  waiting_on_client:
    "We need something from the client: information, access, content or approval. The SLA clock pauses from now until the ticket leaves On hold.",
  third_party: "A host, vendor or other outside party. The SLA clock keeps running.",
  internal_blocker: "Blocked on our side. The SLA clock keeps running.",
};

const HOLD_OPTIONS: ReasonOption<HoldReason>[] = HOLD_REASONS.map((value) => ({
  value,
  label: HOLD_REASON_LABEL[value],
  description: DESCRIPTION[value],
  noteRequired: value === "waiting_on_client",
}));

export type HoldDialogContext = {
  /** "TKT-398 · Hosting migration for Bayview Law" */
  subject: ReactNode;
  /** Set only when changing an existing reason ("Change reason"); otherwise nothing is pre-selected. */
  initialReason?: HoldReason | null;
  initialNote?: string;
  /** Saves the hold; return an error message to keep the dialog open, or null once saved. */
  onSubmit: (hold: { reason: HoldReason; note: string }) => Promise<string | null>;
  /** Cancel / Escape / ✕ (not after a successful save). */
  onCancel?: () => void;
};

export function useHoldReasonDialog() {
  const [ctx, setCtx] = useState<HoldDialogContext | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const savedRef = useRef(false);

  const dialog = (
    <ReasonDialog<HoldReason>
      key={openKey}
      open={ctx !== null}
      title="Why is this ticket on hold?"
      subject={ctx?.subject}
      options={HOLD_OPTIONS}
      initialReason={ctx?.initialReason ?? null}
      initialNote={ctx?.initialNote ?? ""}
      noteLabel={(r) => (r === "waiting_on_client" ? "What are we waiting for? (required)" : "Note (optional)")}
      notePlaceholder="e.g. Hosting login for the staging server, asked by email 10:12"
      noteMin={HOLD_NOTE_MIN}
      footerNote="The pause starts now. It can't be backdated."
      confirmLabel="Put on hold"
      onConfirm={async (v) => {
        const current = ctx;
        if (!current) return null;
        const err = await current.onSubmit(v);
        if (!err) {
          savedRef.current = true;
          setCtx(null);
        }
        return err;
      }}
      onClose={() => {
        if (!savedRef.current) ctx?.onCancel?.();
        setCtx(null);
      }}
    />
  );

  return {
    open: (next: HoldDialogContext) => {
      savedRef.current = false;
      setOpenKey((k) => k + 1);
      setCtx(next);
    },
    dialog,
  };
}
