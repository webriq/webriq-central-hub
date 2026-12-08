"use client";

import { useRef, useState, type ReactNode } from "react";
import { FOR_CLIENT_APPROVAL, mustGiveOutcome, type AcceptanceInput } from "@/lib/scorecard/acceptance";
import { ReasonDialog, type ReasonOption } from "./reason-dialog";

// Task 523 (D4, D5) — "What did the client say?": asked when a PM / admin moves a task or ticket OUT of for_client_approval.
// `ask()` resolves immediately (no dialog) for every other change or role; otherwise it opens the dialog and resolves with the
// outcome to send as `acceptance` in the PATCH, or { proceed: false } when cancelled (the caller then leaves the status alone).
// A developer is never asked (D5): their exit is saved and waits on the overview for the project PM.
// The dialog saves nothing itself: the caller's own PATCH does, so each page keeps its existing error handling.

type Choice = "accepted" | "accepted_minor" | "major:not_as_instructed" | "major:client_changed" | "major:new_scope" | "new_request";

const OPTIONS: ReasonOption<Choice>[] = [
  { value: "accepted", label: "Accepted", description: "The client is happy with it as delivered.", noteRequired: false, group: "Accepted" },
  { value: "accepted_minor", label: "Accepted with minor changes", description: "Small tweaks only: wording, spacing, a colour.", noteRequired: false, group: "Accepted" },
  { value: "major:not_as_instructed", label: "Not done as instructed", description: "The client sent it back because it doesn't match what they asked for.", noteRequired: true, group: "Major correction" },
  { value: "major:client_changed", label: "Client changed their mind", description: "It matches what they asked, but they now want something different.", noteRequired: true, group: "Major correction" },
  { value: "major:new_scope", label: "New scope", description: "They want more than was agreed. The new work becomes a new task.", noteRequired: true, group: "Major correction" },
  { value: "new_request", label: "New request", description: "The client's reply is a separate, new ask.", noteRequired: false, group: "Not counted" },
];

const FOOTER: Record<Choice, string | null> = {
  accepted: null,
  accepted_minor: null,
  "major:not_as_instructed": "Counts as rework, and as not accepted first time.",
  "major:client_changed": "Counts as not accepted first time. It is not rework.",
  "major:new_scope": "Counts as not accepted first time. It is not rework.",
  new_request: "Not counted in first-pass or rework.",
};

export function toAcceptance(choice: Choice, note: string): AcceptanceInput {
  const n = note.trim();
  if (choice.startsWith("major:")) {
    return { outcome: "major_correction", return_reason: choice.slice(6) as "not_as_instructed" | "client_changed" | "new_scope", ...(n ? { note: n } : {}) };
  }
  return { outcome: choice as "accepted" | "accepted_minor" | "new_request", ...(n ? { note: n } : {}) };
}

export type AcceptanceAsk = {
  /** The status BEFORE the change. */
  from: string | null | undefined;
  to: string;
  /** The EFFECTIVE role of the person making the change. */
  role: string | null | undefined;
  /** "TSK-1150 · Booking widget" */
  subject: ReactNode;
};
export type AcceptanceAnswer = { proceed: true; acceptance?: AcceptanceInput } | { proceed: false };

/** `confirmLabel` is the dialog's confirm button; the default suits the status writers (the move happens right after). */
export function useAcceptanceGate(isDark = false, confirmLabel = "Record and move") {
  const [open, setOpen] = useState<{ subject: ReactNode } | null>(null);
  const [openKey, setOpenKey] = useState(0);
  const resolver = useRef<((a: AcceptanceAnswer) => void) | null>(null);

  function show(subject: ReactNode): Promise<AcceptanceAnswer> {
    return new Promise((resolve) => {
      resolver.current = resolve;
      setOpenKey((k) => k + 1);
      setOpen({ subject });
    });
  }
  function ask(a: AcceptanceAsk): Promise<AcceptanceAnswer> {
    if (a.from !== FOR_CLIENT_APPROVAL || a.to === FOR_CLIENT_APPROVAL || !mustGiveOutcome(a.role)) return Promise.resolve({ proceed: true });
    return show(a.subject);
  }
  /**
   * Task 526 — sends the status PATCH. If the route still answers 422 `acceptance_required` (a role the UI didn't expect to ask), it opens the
   * prompt then and sends once more with the outcome. Cancelling returns the original 422 response, so the caller reverts as for any failure.
   */
  async function patchStatus(url: string, body: Record<string, unknown>, ans: AcceptanceAnswer, subject: ReactNode): Promise<Response> {
    const post = (acceptance?: AcceptanceInput) =>
      fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(acceptance ? { ...body, acceptance } : body) });
    const given = ans.proceed ? ans.acceptance : undefined;
    const res = await post(given);
    if (res.status !== 422 || given) return res;
    const err = ((await res.clone().json().catch(() => null)) as { error?: string } | null)?.error;
    if (err !== "acceptance_required") return res;
    const again = await show(subject);
    return again.proceed && again.acceptance ? post(again.acceptance) : res;
  }
  function settle(answer: AcceptanceAnswer) {
    resolver.current?.(answer);
    resolver.current = null;
    setOpen(null);
  }

  const dialog = (
    <ReasonDialog<Choice>
      key={openKey}
      open={open !== null}
      title="What did the client say?"
      subject={open?.subject}
      options={OPTIONS}
      noteLabel={(r) => (r?.startsWith("major:") ? "What did they ask for? (required)" : "Note (optional)")}
      notePlaceholder="e.g. Wants the pricing table restructured, email Jan 22"
      noteMin={10}
      footerNote={(r) => (r ? FOOTER[r] : null)}
      confirmLabel={confirmLabel}
      isDark={isDark}
      onConfirm={async ({ reason, note }) => {
        settle({ proceed: true, acceptance: toAcceptance(reason, note) });
        return null;
      }}
      onClose={() => settle({ proceed: false })}
    />
  );
  return { ask, dialog, patchStatus };
}
