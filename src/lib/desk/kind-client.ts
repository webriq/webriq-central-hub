// Task 594 — browser helper for PATCH /api/desk/tickets/[ticketId]/kind, shared by the Inbox table and the ticket detail page.
import type { TicketKind } from "./ticket-kind";

export type KindResult = { ok: true } | { ok: false; error: string };

export const KIND_UNAVAILABLE = "Ticket types are not available yet (migration 233 not applied).";

export async function patchTicketKind(ticketId: string, kind: TicketKind | null): Promise<KindResult> {
  try {
    const res = await fetch(`/api/desk/tickets/${ticketId}/kind`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.ok) return { ok: true };
    return { ok: false, error: data.error === "not_migrated" ? KIND_UNAVAILABLE : data.error ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Network error. Try again." };
  }
}
