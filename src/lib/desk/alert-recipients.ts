// Task 649 PR3 — who gets the AI triage MOOD alert (IRATE, or FRUSTRATED on a HIGH / CRITICAL ticket; task 596). The pure parts: the two columns migration 263 adds to
// desk_triage_settings, what a NULL means, the Settings PATCH validation, the "column missing" test and who one alert reaches. No I/O: alertMood (triage-server.ts) loads
// the directory and delivers. Run by _docs/task/649-alerts-digest.check.ts.
import { MAX_NAMED } from "./due-today";
import { DESK_RECIPIENT_ROLES, isAcceptedRole, normalizeRoles, resolveDeskRecipients, type DeskDirectory, type DeskRecipientRole } from "./recipients";
import type { TicketPmFallback } from "@/lib/escalation/plan";

/** Today's audience: the PMs of the ticket's customer, else Escalation's "no PM" fallback. A NULL `alert_recipient_roles` (never chosen) means this. */
export const DEFAULT_ALERT_ROLES: readonly DeskRecipientRole[] = ["assigned_pm"];
export const ALERT_COLS = "alert_recipient_roles, alert_recipient_profile_ids";

export type AlertRecipients = {
  /** false = nobody has chosen yet: the default applies and nothing was saved (the column is NULL). */
  custom: boolean;
  roles: DeskRecipientRole[];
  profileIds: string[];
};
export const DEFAULT_ALERT_RECIPIENTS: AlertRecipients = { custom: false, roles: [...DEFAULT_ALERT_ROLES], profileIds: [] };

type Row = { alert_recipient_roles?: unknown; alert_recipient_profile_ids?: unknown };

/** A row (or none) → the recipients. NULL roles = never chosen = the default. Unknown roles are dropped; never throws. */
export function parseAlertRow(row: Row | null | undefined): AlertRecipients {
  if (!row || !Array.isArray(row.alert_recipient_roles)) return DEFAULT_ALERT_RECIPIENTS;
  const ids = Array.isArray(row.alert_recipient_profile_ids) ? row.alert_recipient_profile_ids.filter((x): x is string => typeof x === "string") : [];
  return { custom: true, roles: normalizeRoles(row.alert_recipient_roles), profileIds: [...new Set(ids)] };
}

/** True when an error says migration 263's alert columns are missing (alertMood then uses the default audience and still tells people). */
export function isAlertColumnMissing(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (["42703", "PGRST204"].includes(e.code ?? "")) return true;
  return /alert_recipient.*(does not exist|schema cache|could not find)/i.test(e.message ?? "");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validates the alert part of the desk-triage PATCH body. `alert_recipient_roles: null` resets to the default (it writes NULL, never {assigned_pm}, so a later change of the
 * default still applies; the ids are cleared too); otherwise both keys are written together. Returns the DB columns to write, or null when the body has no alert key.
 */
export function validateAlertPatch(body: Record<string, unknown>): { ok: true; set: Record<string, unknown> | null } | { ok: false; error: string } {
  const hasRoles = body.alert_recipient_roles !== undefined;
  const hasIds = body.alert_recipient_profile_ids !== undefined;
  if (!hasRoles && !hasIds) return { ok: true, set: null };
  if (body.alert_recipient_roles === null) {
    if (hasIds && !(Array.isArray(body.alert_recipient_profile_ids) && body.alert_recipient_profile_ids.length === 0)) return { ok: false, error: "A reset to the default takes no people" };
    return { ok: true, set: { alert_recipient_roles: null, alert_recipient_profile_ids: [] } };
  }
  if (!hasRoles || !hasIds) return { ok: false, error: "Send alert_recipient_roles and alert_recipient_profile_ids together" };
  const roles = body.alert_recipient_roles;
  const ids = body.alert_recipient_profile_ids;
  if (!Array.isArray(roles) || roles.some((r) => !isAcceptedRole(r))) return { ok: false, error: `alert_recipient_roles may only hold: ${DESK_RECIPIENT_ROLES.join(", ")}` };
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string" || !UUID.test(x))) return { ok: false, error: "alert_recipient_profile_ids must be a list of user ids" };
  if (new Set(ids).size > MAX_NAMED) return { ok: false, error: `Name at most ${MAX_NAMED} people` };
  return { ok: true, set: { alert_recipient_roles: normalizeRoles(roles), alert_recipient_profile_ids: [...new Set(ids as string[])] } };
}

/**
 * Everyone one mood alert reaches, before the inactive / access / test-data filters: the chosen roles and named people resolved for this ticket. Whole-group roles mean a
 * push to everyone in that group. A ticket with no customer still uses the PM fallback (today's behaviour). Sorted, no duplicates. Pure.
 */
export function alertAudience(chosen: AlertRecipients, ctx: { customerId: string | null; assignees?: readonly string[] }, dir: DeskDirectory, fallback: TicketPmFallback): string[] {
  return resolveDeskRecipients(chosen.roles, chosen.profileIds, { projectId: null, assignees: ctx.assignees ?? [], customerId: ctx.customerId, fallbackWithoutCustomer: true }, dir, fallback);
}
