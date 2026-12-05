import { CONFIG_ROLES, PERMISSIONS, permissionDef, type ConfigRole, type PermissionKey, type PermissionParams, type Scope } from "./catalog";

// Task 508 — pure, client-safe permission helpers. Server code gets a role's values with
// loadPermissions() (./load.ts); Client Components read them from usePermissions().

export type PermissionRow = { scope: Scope; params: PermissionParams | null };

/** A role's effective permissions. Plain data so it can be passed from server to client. */
export type Permissions = { full: boolean; rows: Record<string, PermissionRow> };

const FULL: Permissions = { full: true, rows: {} };

export function isFullAccessRole(role: string | null | undefined): boolean {
  return role === "admin" || role === "super_admin";
}

export function isConfigRole(role: string | null | undefined): role is ConfigRole {
  return (CONFIG_ROLES as readonly string[]).includes(role ?? "");
}

function defaultRow(key: string, role: ConfigRole): PermissionRow {
  const def = permissionDef(key)!;
  return { scope: def.defaults[role], params: def.params ? { statuses: [...def.params.statuses] } : null };
}

/** The catalog defaults for a role (= today's hard-coded behaviour). Unknown or null role → everything `none`. */
export function defaultPermissions(role: string | null | undefined): Permissions {
  if (isFullAccessRole(role)) return FULL;
  if (!isConfigRole(role)) return { full: false, rows: {} };
  return { full: false, rows: Object.fromEntries(PERMISSIONS.map((p) => [p.key, defaultRow(p.key, role)])) };
}

/**
 * Stored rows over the defaults. A key with no stored row keeps its catalog default: in phase 1 the
 * default is the ceiling (validateCell), so this can't widen access, and it keeps a new key working
 * while its seed migration is still unapplied. Rows for keys no longer in the catalog are dropped.
 */
export function mergePermissions(role: string | null | undefined, stored: { action: string; scope: string; params: unknown }[]): Permissions {
  const base = defaultPermissions(role);
  if (base.full) return base;
  const rows = { ...base.rows };
  for (const r of stored) {
    if (!(r.action in rows)) continue;
    rows[r.action] = { scope: r.scope as Scope, params: (r.params as PermissionParams | null) ?? null };
  }
  return { full: false, rows };
}

export function can(perms: Permissions, key: PermissionKey): Scope {
  if (perms.full) return "all";
  return perms.rows[key]?.scope ?? "none";
}

/** For `all` / `none` actions: whether the role has the action at all. */
export function hasPermission(perms: Permissions, key: PermissionKey): boolean {
  return can(perms, key) !== "none";
}

/** Statuses a list-type action allows. Full access → the catalog's full choice list. */
export function statusesOf(perms: Permissions, key: PermissionKey): string[] {
  const def = permissionDef(key);
  if (perms.full) return def?.params ? [...def.params.statuses] : [];
  return perms.rows[key]?.params?.statuses ?? [];
}

/** Whether a scope covers one row. The caller decides what `own` / `member` mean for that action. */
export function allows(scope: Scope, row: { own?: boolean; member?: boolean }): boolean {
  if (scope === "all") return true;
  if (scope === "member") return row.member === true;
  if (scope === "own") return row.own === true;
  return false;
}
