// Task 533 — browser helper for PATCH /api/desk/tickets/[ticketId]/status, shared by the Inbox table and the ticket detail page.
import type { HoldReason } from "./hold";

export type TicketStatusValue = "open" | "on_hold" | "escalated" | "closed";

export type StatusResult =
  | { ok: true; holdSaved: boolean | null }
  | { ok: false; error: string };

const ERROR_TEXT: Record<string, string> = {
  hold_reason_required: "Choose a reason for putting this ticket on hold.",
  hold_note_required: "Add a note of at least 10 characters for Waiting on client.",
};

export async function patchTicketStatus(
  ticketId: string,
  status: TicketStatusValue,
  hold?: { reason: HoldReason; note: string },
): Promise<StatusResult> {
  try {
    const res = await fetch(`/api/desk/tickets/${ticketId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(status === "on_hold" && hold ? { status, hold } : { status }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; hold_saved?: boolean };
    if (!res.ok) return { ok: false, error: (data.error && ERROR_TEXT[data.error]) || data.error || `HTTP ${res.status}` };
    return { ok: true, holdSaved: typeof data.hold_saved === "boolean" ? data.hold_saved : null };
  } catch {
    return { ok: false, error: "Network error. Try again." };
  }
}
