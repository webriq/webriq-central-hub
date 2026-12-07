// Task 533 (D12) — the reason for putting a Desk Inbox ticket "On hold". Shared by the status route (server rules) and the
// reason dialog (labels / client check). Pure, no imports: runs under `npx tsx` (see hold-reason.check.ts).

export const HOLD_REASONS = ["waiting_on_client", "third_party", "internal_blocker"] as const;
export type HoldReason = (typeof HOLD_REASONS)[number];

export const HOLD_REASON_LABEL: Record<HoldReason, string> = {
  waiting_on_client: "Waiting on client",
  third_party: "Waiting on a third party",
  internal_blocker: "Internal blocker",
};
// Short form for the status chip ("On hold · Waiting on client").
export const HOLD_REASON_CHIP: Record<HoldReason, string> = {
  waiting_on_client: "Waiting on client",
  third_party: "Third party",
  internal_blocker: "Internal",
};

/** Waiting on client needs a note of at least this many characters (trimmed): the evidence of what we are waiting for. */
export const HOLD_NOTE_MIN = 10;

export function isHoldReason(v: unknown): v is HoldReason {
  return typeof v === "string" && (HOLD_REASONS as readonly string[]).includes(v);
}

export function holdNoteError(reason: HoldReason | null, note: string): "hold_reason_required" | "hold_note_required" | null {
  if (!reason) return "hold_reason_required";
  if (reason === "waiting_on_client" && note.trim().length < HOLD_NOTE_MIN) return "hold_note_required";
  return null;
}

export type ParsedHold =
  | { ok: true; hold: { reason: HoldReason; note: string | null } | null }
  | { ok: false; error: "hold_reason_required" | "hold_note_required" };

/**
 * The `hold` object of PATCH …/status. Only `status = on_hold` looks at it (any other status ignores it: the database clears the
 * columns). on_hold needs a valid reason; waiting_on_client also needs a note of HOLD_NOTE_MIN+ characters (trimmed).
 */
export function parseHold(status: string, hold: unknown): ParsedHold {
  if (status !== "on_hold") return { ok: true, hold: null };
  const h = hold && typeof hold === "object" ? (hold as { reason?: unknown; note?: unknown }) : {};
  const reason = isHoldReason(h.reason) ? h.reason : null;
  const note = typeof h.note === "string" ? h.note.trim() : "";
  const err = holdNoteError(reason, note);
  if (err || !reason) return { ok: false, error: err ?? "hold_reason_required" };
  return { ok: true, hold: { reason, note: note || null } };
}

/** Postgres 42703 on a hold_* column: migration 220 is not applied yet (readers retry without the columns). */
export function isMissingHoldColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === "42703" && /\bhold_(reason|note|since)\b/.test(error.message ?? "");
}
