// Task 646 — who receives the 08:00 AI triage digest (task 603). The pure parts: the two columns migration 262 adds to desk_triage_settings, what a NULL means, the
// Settings PATCH validation and the "column missing" test. No I/O: the cron (src/app/api/cron/desk-triage-digest/run.ts) loads the people and delivers.
// Task 649 PR3: the same six roles as every Desk section (src/lib/desk/recipients.ts). Whole-group roles and named people get the FULL digest; Assignees, Assigned PMs and
// Project owner PM get a digest of only their own tickets (digestLists). Who is finally reached is decided by filterDeskRecipients() (due-today.ts). Run by
// _docs/task/646-digest-recipients.check.ts and _docs/task/649-alerts-digest.check.ts.
import { MAX_NAMED } from "./due-today";
import { DESK_RECIPIENT_ROLES, isAcceptedRole, isTicketScoped, normalizeRoles, resolveDeskRecipients, type DeskDirectory, type DeskRecipientRole } from "./recipients";
import type { DigestItem } from "./triage-digest";
import type { TicketPmFallback } from "@/lib/escalation/plan";

/** Today's audience: every admin and super admin, and every PM. A NULL `digest_recipient_roles` (never chosen) means this. */
export const DEFAULT_DIGEST_ROLES: readonly DeskRecipientRole[] = ["admins", "all_pm"];
export const DIGEST_COLS = "digest_recipient_roles, digest_recipient_profile_ids";

export type DigestRecipients = {
  /** false = nobody has chosen yet: the default audience applies and nothing was saved. */
  custom: boolean;
  /** The roles that apply (the default pair while `custom` is false). An empty list with no people means an admin chose nobody. */
  roles: DeskRecipientRole[];
  profileIds: string[];
};
export const DEFAULT_DIGEST_RECIPIENTS: DigestRecipients = { custom: false, roles: [...DEFAULT_DIGEST_ROLES], profileIds: [] };

type Row = { digest_recipient_roles?: unknown; digest_recipient_profile_ids?: unknown };

/** A row (or none) → the recipients. NULL roles = never chosen = the default. Unknown roles are dropped; never throws. */
export function parseDigestRow(row: Row | null | undefined): DigestRecipients {
  if (!row || !Array.isArray(row.digest_recipient_roles)) return DEFAULT_DIGEST_RECIPIENTS;
  const roles = normalizeRoles(row.digest_recipient_roles);
  const ids = Array.isArray(row.digest_recipient_profile_ids) ? row.digest_recipient_profile_ids.filter((x): x is string => typeof x === "string") : [];
  return { custom: true, roles: [...new Set(roles)], profileIds: [...new Set(ids)] };
}

/** True when an error says migration 262's columns are missing (the run then uses the default audience and still sends). */
export function isDigestColumnMissing(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (["42703", "PGRST204"].includes(e.code ?? "")) return true;
  return /digest_recipient.*(does not exist|schema cache|could not find)/i.test(e.message ?? "");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DIGEST_KEYS = ["digest_recipient_roles", "digest_recipient_profile_ids"] as const;

/**
 * Validates the digest part of the desk-triage PATCH body. `digest_recipient_roles: null` resets to the default (the ids are then cleared too); otherwise both keys
 * are written together so the saved pair is always consistent. Returns the DB columns to write, or null when the body has no digest key.
 */
export function validateDigestPatch(body: Record<string, unknown>): { ok: true; set: Record<string, unknown> | null } | { ok: false; error: string } {
  const hasRoles = body.digest_recipient_roles !== undefined;
  const hasIds = body.digest_recipient_profile_ids !== undefined;
  if (!hasRoles && !hasIds) return { ok: true, set: null };
  if (body.digest_recipient_roles === null) {
    if (hasIds && !(Array.isArray(body.digest_recipient_profile_ids) && body.digest_recipient_profile_ids.length === 0)) return { ok: false, error: "A reset to the default takes no people" };
    return { ok: true, set: { digest_recipient_roles: null, digest_recipient_profile_ids: [] } };
  }
  if (!hasRoles || !hasIds) return { ok: false, error: "Send digest_recipient_roles and digest_recipient_profile_ids together" };
  const roles = body.digest_recipient_roles;
  const ids = body.digest_recipient_profile_ids;
  if (!Array.isArray(roles) || roles.some((r) => !isAcceptedRole(r))) return { ok: false, error: `digest_recipient_roles may only hold: ${DESK_RECIPIENT_ROLES.join(", ")}` };
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string" || !UUID.test(x))) return { ok: false, error: "digest_recipient_profile_ids must be a list of user ids" };
  if (new Set(ids).size > MAX_NAMED) return { ok: false, error: `Name at most ${MAX_NAMED} people` };
  return { ok: true, set: { digest_recipient_roles: normalizeRoles(roles), digest_recipient_profile_ids: [...new Set(ids as string[])] } };
}

/** An item belongs in a person's own (scoped) digest only if it is a real ticket (the AI said TICKET and nobody tagged it spam, newsletter, ...) with a customer. */
const isScopable = (i: DigestItem): boolean => i.ticket === "TICKET" && i.kind === null && !!i.customerId;

/**
 * Task 649: recipient id → the items of that person's digest, before any inactive / client / access filtering. Someone reached by a whole-group role or by name gets every
 * item (the full digest, as before). Otherwise a person gets the items that resolve to them through a ticket-scoped role (assignees = the thread's staff, assigned PM = the
 * customer's PMs else `fallback`, project owner PM = owners of the customer's projects). Items that are not tickets, or have no customer (spam, newsletters), appear only in
 * full digests, never in a scoped one. Pure.
 */
export function digestLists(items: readonly DigestItem[], roles: readonly unknown[], named: readonly string[], dir: DeskDirectory, fallback: TicketPmFallback): Map<string, DigestItem[]> {
  const chosen = normalizeRoles(roles);
  const scoped = chosen.filter(isTicketScoped);
  const everyone = new Set(resolveDeskRecipients(chosen.filter((r) => !isTicketScoped(r)), named, { projectId: null, assignees: [] }, dir, fallback));
  const out = new Map<string, DigestItem[]>();
  for (const id of everyone) out.set(id, [...items]);
  if (!scoped.length) return out;
  const own = new Map<string, DigestItem[]>();
  for (const it of items) {
    if (!isScopable(it)) continue;
    for (const id of resolveDeskRecipients(scoped, [], { projectId: null, assignees: it.assignees ?? [], customerId: it.customerId ?? null }, dir, fallback)) {
      if (!everyone.has(id)) own.set(id, [...(own.get(id) ?? []), it]);
    }
  }
  for (const [id, list] of own) out.set(id, list);
  return out;
}
