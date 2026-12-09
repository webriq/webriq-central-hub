// Task 601 — December 2026 trial: an admin can count one Desk ticket as Met (SLA) / on time (On-time) with a written reason. Pure rules; the
// reads and writes live in ticket-override-data.ts and the PATCH route. The override changes only how the ticket is scored: its timestamps,
// status, Desk and escalation are untouched (escalation passes no period key, so it never sees an override).

/** The one scored period an override may exist for (the table's CHECK says the same; a later decision can extend both). */
export const OVERRIDE_QUARTER = "2026-12-trial";
export const MIN_REASON = 10;

/** Admins and super admins set and clear it (hard-coded like the project list); the table's RLS says the same. PMs read. */
export const OVERRIDE_WRITERS = ["admin", "super_admin"];
export const canSetOverride = (role: string | null | undefined): boolean => !!role && OVERRIDE_WRITERS.includes(role);

/** Overrides are read only while the scored period is the trial. Callers without a period key (escalation, the spot-check draw) never get them. */
export const overrideApplies = (period: { key?: string }): boolean => period.key === OVERRIDE_QUARTER;

export type TicketOverride = { reason: string; by: string | null };

export const overrideNote = (o: TicketOverride): string => `Counted as Met (trial override by ${o.by ?? "an admin"}): ${o.reason}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const reasonOk = (reason: string): boolean => reason.trim().length >= MIN_REASON;

export type OverridePlan =
  | { ok: true; inboxId: string; action: "set"; reason: string }
  | { ok: true; inboxId: string; action: "clear" }
  | { ok: false; error: "bad_ticket" | "bad_action" | "reason_required" };

/** Validates a PATCH body: { inbox_id, action: 'set' | 'clear', reason? }. A clear needs no reason (the log keeps the old one). */
export function planOverride(body: { inbox_id?: unknown; action?: unknown; reason?: unknown }): OverridePlan {
  if (typeof body.inbox_id !== "string" || !UUID.test(body.inbox_id)) return { ok: false, error: "bad_ticket" };
  if (body.action === "clear") return { ok: true, inboxId: body.inbox_id, action: "clear" };
  if (body.action !== "set") return { ok: false, error: "bad_action" };
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!reasonOk(reason)) return { ok: false, error: "reason_required" };
  return { ok: true, inboxId: body.inbox_id, action: "set", reason };
}

/** SLA: Met when both targets were met, or when an admin overrode it. */
export const slaMetWith = (responseMet: boolean, resolutionMet: boolean, override: TicketOverride | null | undefined): boolean => !!override || (responseMet && resolutionMet);
/** On-time ticket row: the verdict, with an override turning a late ticket "good" (a pending one stays pending: nothing is due yet). */
export const ontimeVerdictWith = (verdict: "good" | "late" | "pending", override: TicketOverride | null | undefined): "good" | "late" | "pending" => (override && verdict !== "pending" ? "good" : verdict);
