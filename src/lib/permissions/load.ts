import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createClient } from "@/lib/supabase/server";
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
