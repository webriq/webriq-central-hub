import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import { MeasureUnavailable } from "./paginate";
import { DEFAULT_SLA_WINDOW, SLA_DEADLINE_MODE, type SlaUnit, type SlaWindow } from "./sla-deadline";
import { SLA_SEVERITIES, type SlaSeverity } from "./severity";
import { currentLimits, pickVersion, policyDays, type SlaLimits, type SlaVersion } from "./sla-versions";

// Task 513 — the SLA target per severity (D3, R1). The deadline arithmetic (business days, the 07:00–19:00 Manila window,
// holidays) is 519's; this only reads the stored policy.
export type SlaPolicy = Database["public"]["Tables"]["sla_policies"]["Row"];
export type SlaPolicies = Record<SlaSeverity, SlaPolicy>;

const TABLE_MISSING = new Set(["42P01", "PGRST205"]);

/** The policies keyed by severity (session client). `null` = no rows, or the table is missing → the SLA measure is "not measured". */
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

// ── Task 638 — the days per severity, versioned (migration 257) ──────────────────────────────────────────────────────────

const VERSION_COLS = "id, severity, reply_days, close_days, effective_from, set_by, set_at, based_on";
const PAGE = 1000;

/**
 * Every saved version (all severities, oldest to newest). `null` ONLY when the table does not exist yet (42P01 / PGRST205): the caller then reads sla_policies
 * as before. Any other read error throws: scoring with the wrong days must never happen quietly.
 */
export async function loadSlaVersions(client?: SupabaseClient<Database>): Promise<SlaVersion[] | null> {
  const db = client ?? (await createClient());
  const all: SlaVersion[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("sla_policy_versions").select(VERSION_COLS).order("id").range(from, from + PAGE - 1);
    if (error) {
      if (error.code && TABLE_MISSING.has(error.code)) return null;
      throw new Error(`failed to load sla_policy_versions: ${error.message}`);
    }
    all.push(...((data ?? []) as SlaVersion[]));
    if (!data || data.length < PAGE) break;
  }
  return all;
}

export type TicketSlaRule = {
  response: { value: number; unit: SlaUnit };
  resolution: { value: number; unit: SlaUnit };
  window: SlaWindow;
};
export type SlaRules = {
  /** "versions" = migration 257 is in use; "policies" = it is not applied yet and sla_policies is read as before. */
  source: "versions" | "policies";
  forTicket(severity: SlaSeverity, createdAt: string): TicketSlaRule;
};

const toMinute = (t: string): number => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };

/**
 * What a ticket is judged on. Migration 257 applied: the version of its current severity in force when it was created (calendar days; in the old business-time
 * mode the sla_policies row is used, because 0 days cannot be a business-time value). Not applied: sla_policies exactly as before. Applied but empty (or a
 * severity without a row), or any read error: throws (a plain Error, NOT MeasureUnavailable, so the escalation run and the spot-check draw fail loudly instead of
 * reporting "skipped").
 */
export async function loadSlaRules(client?: SupabaseClient<Database>): Promise<SlaRules | null> {
  const policies = await loadSlaPolicies(client);
  const versions = await loadSlaVersions(client);
  const windowOf = (s: SlaSeverity): SlaWindow => (policies ? { startMinute: toMinute(policies[s].window_start), endMinute: toMinute(policies[s].window_end) } : DEFAULT_SLA_WINDOW);
  const fromPolicy = (s: SlaSeverity): TicketSlaRule => {
    const p = policies![s];
    return { response: { value: p.response_value, unit: p.response_unit }, resolution: { value: p.resolution_value, unit: p.resolution_unit }, window: windowOf(s) };
  };
  if (versions === null) {
    if (!policies) return null;
    return { source: "policies", forTicket: (s) => fromPolicy(s) };
  }
  if (SLA_SEVERITIES.some((s) => !versions.some((v) => v.severity === s))) throw new Error("sla_policy_versions has no starting values for every severity (migration 257 seed is missing)");
  return {
    source: "versions",
    forTicket(severity, createdAt) {
      if (SLA_DEADLINE_MODE !== "calendar_days") {
        if (!policies) throw new MeasureUnavailable("sla_policies: not set up (migration 218)");
        return fromPolicy(severity);
      }
      const v = pickVersion(versions, severity, createdAt);
      if (!v) throw new Error(`no SLA version for ${severity} in force at ${createdAt}`);
      return { response: { value: v.reply_days, unit: "business_days" }, resolution: { value: v.close_days, unit: "business_days" }, window: windowOf(severity) };
    },
  };
}

/** The days in force today per severity, for the Guide: the newest versions, else (not migrated) the sla_policies rows. null = nothing set up. */
export async function loadSlaLimits(client?: SupabaseClient<Database>): Promise<SlaLimits | null> {
  const versions = await loadSlaVersions(client);
  if (versions !== null) return currentLimits(versions);
  const policies = await loadSlaPolicies(client);
  if (!policies) return null;
  const out = {} as SlaLimits;
  for (const s of SLA_SEVERITIES) out[s] = policyDays(policies[s]);
  return out;
}
