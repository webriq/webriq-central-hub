import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import type { SlaSeverity } from "./severity";

// Task 513 — the SLA target per severity (D3, R1). The deadline arithmetic (business days, the 07:00–19:00 Manila window,
// holidays) is 519's; this only reads the stored policy.
export type SlaPolicy = Database["public"]["Tables"]["sla_policies"]["Row"];
export type SlaPolicies = Record<SlaSeverity, SlaPolicy>;

const TABLE_MISSING = new Set(["42P01", "PGRST205"]);

/** The policies keyed by severity (session client). `null` = migration 218 not applied or no rows → callers show "SLA policy not set up". */
export async function loadSlaPolicies(client?: SupabaseClient<Database>): Promise<SlaPolicies | null> {
  const db = client ?? (await createClient());
  const { data, error } = await db.from("sla_policies").select("*");
  if (error) {
    if (error.code && TABLE_MISSING.has(error.code)) return null;
    throw new Error(`failed to load sla_policies: ${error.message}`);
  }
  if (!data || data.length === 0) return null;
  const map = {} as SlaPolicies;
  for (const row of data) map[row.severity] = row;
  return map;
}
