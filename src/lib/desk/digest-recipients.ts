// Task 646 — who receives the 08:00 AI triage digest (task 603). The pure parts: the two columns migration 262 adds to desk_triage_settings, what a NULL means, the
// Settings PATCH validation and the "column missing" test. No I/O: the cron (src/app/api/cron/desk-triage-digest/run.ts) loads the people and delivers, and
// who is actually reached is decided by pickRecipients() from src/lib/desk/due-today.ts (641), shared as it is. Run by _docs/task/646-digest-recipients.check.ts.
import { MAX_NAMED, RECIPIENT_KINDS, type RecipientKind } from "./due-today";

/** Today's audience: every admin and super admin, and every PM. A NULL `digest_recipient_roles` (never chosen) means this. */
export const DEFAULT_DIGEST_ROLES: readonly RecipientKind[] = ["admins", "all_pm"];
export const DIGEST_COLS = "digest_recipient_roles, digest_recipient_profile_ids";

export type DigestRecipients = {
  /** false = nobody has chosen yet: the default audience applies and nothing was saved. */
  custom: boolean;
  /** The roles that apply (the default pair while `custom` is false). An empty list with no people means an admin chose nobody. */
  roles: RecipientKind[];
  profileIds: string[];
};
export const DEFAULT_DIGEST_RECIPIENTS: DigestRecipients = { custom: false, roles: [...DEFAULT_DIGEST_ROLES], profileIds: [] };

type Row = { digest_recipient_roles?: unknown; digest_recipient_profile_ids?: unknown };

/** A row (or none) → the recipients. NULL roles = never chosen = the default. Unknown roles are dropped; never throws. */
export function parseDigestRow(row: Row | null | undefined): DigestRecipients {
  if (!row || !Array.isArray(row.digest_recipient_roles)) return DEFAULT_DIGEST_RECIPIENTS;
  const roles = row.digest_recipient_roles.filter((r): r is RecipientKind => (RECIPIENT_KINDS as readonly unknown[]).includes(r));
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
  if (!Array.isArray(roles) || roles.some((r) => !(RECIPIENT_KINDS as readonly unknown[]).includes(r))) return { ok: false, error: "digest_recipient_roles may only hold admins and all_pm" };
  if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string" || !UUID.test(x))) return { ok: false, error: "digest_recipient_profile_ids must be a list of user ids" };
  if (new Set(ids).size > MAX_NAMED) return { ok: false, error: `Name at most ${MAX_NAMED} people` };
  return { ok: true, set: { digest_recipient_roles: [...new Set(roles as string[])], digest_recipient_profile_ids: [...new Set(ids as string[])] } };
}
