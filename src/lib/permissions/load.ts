import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createClient } from "@/lib/supabase/server";
import type { RlsArea } from "./catalog";
import { defaultPermissions, isConfigRole, isFullAccessRole, mergePermissions, type Permissions } from "./can";

// Task 508 — a role's permissions from `role_permissions` (migration 196). Server-only.
// Any read failure (migration not applied, network) falls back to the catalog defaults, which are
// exactly today's hard-coded behaviour: never "deny everything", never "allow everything".

// PostgREST "table not in schema cache" / Postgres "undefined table": migration 196 not applied yet.
export const TABLE_MISSING = new Set(["PGRST205", "42P01"]);
export const ROLE_PERMISSIONS_MISSING =
  "Migration 196 (role_permissions, task 508) is not applied yet. Everyone keeps the default permissions until it is.";

async function fetchPermissions(client: SupabaseClient<Database>, role: string): Promise<Permissions> {
  if (!isConfigRole(role)) return defaultPermissions(role);
  const { data, error } = await client.from("role_permissions").select("action, scope, params").eq("role", role);
  if (error) {
    if (!TABLE_MISSING.has(error.code)) console.warn("[permissions] falling back to defaults:", error.message);
    return defaultPermissions(role);
  }
  return mergePermissions(role, data ?? []);
}

const loadWithSession = cache(async (role: string) => fetchPermissions(await createClient(), role));

/**
 * Pass the role the caller already gates on (after asTestRole(), so a Test User on test data gets
 * pm's permissions). `client` is for callers without a cookie session (the MCP route).
 */
export async function loadPermissions(role: string | null | undefined, client?: SupabaseClient<Database>): Promise<Permissions> {
  if (!role || isFullAccessRole(role)) return defaultPermissions(role);
  return client ? fetchPermissions(client, role) : loadWithSession(role);
}

// Whether an area's RLS migration is applied (task 509a: projects = 201; task 509b: customers = 203; task 509c: desk = 211; task 509e PR 2b: programme = 251). Each creates
// `<area>_rls_converted()` as a marker. Until then Settings may not widen that area's `rlsGated` keys, because the
// old RLS would reject the widened role's writes. A success is cached per area for 5 minutes (so a rollback is
// noticed without a restart); any failure (not applied, network) answers false = narrow-only, is never cached,
// and is retried on the next call.
const RLS_CONVERTED_TTL_MS = 5 * 60_000;
const rlsConvertedUntil: Record<RlsArea, number> = { projects: 0, customers: 0, desk: 0, tasks: 0, tickets: 0, programme: 0 };
export async function rlsConverted(area: RlsArea, client?: SupabaseClient<Database>): Promise<boolean> {
  if (Date.now() < rlsConvertedUntil[area]) return true;
  const db = client ?? (await createClient());
  const { data, error } = await (db as unknown as { rpc: (fn: string) => Promise<{ data: unknown; error: unknown }> }).rpc(`${area}_rls_converted`);
  if (error || data !== true) return false;
  rlsConvertedUntil[area] = Date.now() + RLS_CONVERTED_TTL_MS;
  return true;
}

/** Every area at once, for validateCell() and the Settings grid. */
export async function rlsConvertedAreas(client?: SupabaseClient<Database>): Promise<Record<RlsArea, boolean>> {
  const [projects, customers, desk, tasks, tickets, programme] = await Promise.all([rlsConverted("projects", client), rlsConverted("customers", client), rlsConverted("desk", client), rlsConverted("tasks", client), rlsConverted("tickets", client), rlsConverted("programme", client)]);
  return { projects, customers, desk, tasks, tickets, programme };
}
