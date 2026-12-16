// Task 631 — Settings › AI reply: the admin settings behind Desk "Suggest reply" (migration 256, singleton desk_reply_settings). Pure parsing, validation and
// the loader that suggestReply() and the ticket page share. DEFAULTS are today's behaviour, so before 256 is applied, or with nothing changed, nothing differs.
import type { SupabaseClient } from "@supabase/supabase-js";

export const DRAFT_LENGTHS = ["short", "medium", "long"] as const;
export type DraftLength = (typeof DRAFT_LENGTHS)[number];
/** "Under about N words" in the prompt. medium is the 629 value. At ~1.5 tokens per word even long (300) stays well inside MAX_OUTPUT_TOKENS (700). */
export const LENGTH_WORDS: Record<DraftLength, number> = { short: 80, medium: 180, long: 300 };
export const HOUSE_RULES_MAX = 1000;
export const PAST_DAYS_MIN = 7;
export const PAST_DAYS_MAX = 365;

export type ReplySettings = { enabled: boolean; houseRules: string; useKb: boolean; usePastReplies: boolean; pastReplyDays: number; draftLength: DraftLength };
export const DEFAULT_SETTINGS: ReplySettings = { enabled: true, houseRules: "", useKb: true, usePastReplies: true, pastReplyDays: 90, draftLength: "medium" };
export const SETTINGS_COLS = "enabled, house_rules, use_kb, use_past_replies, past_reply_days, draft_length";
/** Codes for a missing TABLE: migration 256 not applied. Reads treat only these as "not migrated": a missing column means the table exists, so a saved "off"
 *  could be ignored; that is "unavailable". */
export const TABLE_MISSING_CODES = new Set(["42P01", "PGRST205"]);
/** For PATCH, a missing column is reported as not_migrated too (409). */
export const MISSING_CODES = new Set(["42P01", "42703", "PGRST205", "PGRST204"]);

export function parseSettingsRow(row: Record<string, unknown> | null | undefined): ReplySettings {
  if (!row) return { ...DEFAULT_SETTINGS };
  const d = DEFAULT_SETTINGS;
  const days = typeof row.past_reply_days === "number" && Number.isInteger(row.past_reply_days) ? Math.min(PAST_DAYS_MAX, Math.max(PAST_DAYS_MIN, row.past_reply_days)) : d.pastReplyDays;
  return {
    enabled: typeof row.enabled === "boolean" ? row.enabled : d.enabled,
    houseRules: typeof row.house_rules === "string" ? row.house_rules.slice(0, HOUSE_RULES_MAX) : d.houseRules,
    useKb: typeof row.use_kb === "boolean" ? row.use_kb : d.useKb,
    usePastReplies: typeof row.use_past_replies === "boolean" ? row.use_past_replies : d.usePastReplies,
    pastReplyDays: days,
    draftLength: DRAFT_LENGTHS.includes(row.draft_length as DraftLength) ? (row.draft_length as DraftLength) : d.draftLength,
  };
}

export type SettingsLoad = { state: "ok"; settings: ReplySettings } | { state: "not_migrated"; settings: ReplySettings } | { state: "unavailable" };

/** Reads the singleton with the CALLER'S session client (RLS: admins and staff with desk.suggest_reply). Table missing -> today's defaults. Any other read
 *  error, or no row visible, is "unavailable": the caller must refuse rather than guess (an admin may have turned Suggest reply off). */
export async function loadReplySettings(supabase: SupabaseClient<never>): Promise<SettingsLoad> {
  const { data, error } = await (supabase as unknown as SupabaseClient).from("desk_reply_settings").select(SETTINGS_COLS).maybeSingle();
  if (error) return TABLE_MISSING_CODES.has(error.code) ? { state: "not_migrated", settings: { ...DEFAULT_SETTINGS } } : { state: "unavailable" };
  if (!data) return { state: "unavailable" };
  return { state: "ok", settings: parseSettingsRow(data as Record<string, unknown>) };
}

type Patch = Partial<{ enabled: boolean; house_rules: string; use_kb: boolean; use_past_replies: boolean; past_reply_days: number; draft_length: DraftLength }>;
/** Strict PATCH validation: only known keys, exact types, no coercion; at least one key. */
export function validatePatch(body: unknown): { ok: true; set: Patch } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Send an object" };
  const b = body as Record<string, unknown>;
  const set: Patch = {};
  for (const key of Object.keys(b)) {
    const v = b[key];
    switch (key) {
      case "enabled": case "use_kb": case "use_past_replies":
        if (typeof v !== "boolean") return { ok: false, error: `${key} must be true or false` };
        set[key] = v; break;
      case "house_rules":
        if (typeof v !== "string") return { ok: false, error: "house_rules must be text" };
        if (v.length > HOUSE_RULES_MAX) return { ok: false, error: `House rules must be ${HOUSE_RULES_MAX} characters or fewer` };
        if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v)) return { ok: false, error: "House rules can't contain control characters" };
        set.house_rules = v.replace(/\r\n?/g, "\n").trim(); break;
      case "past_reply_days":
        if (typeof v !== "number" || !Number.isInteger(v) || v < PAST_DAYS_MIN || v > PAST_DAYS_MAX) return { ok: false, error: `Days must be a whole number from ${PAST_DAYS_MIN} to ${PAST_DAYS_MAX}` };
        set.past_reply_days = v; break;
      case "draft_length":
        if (typeof v !== "string" || !DRAFT_LENGTHS.includes(v as DraftLength)) return { ok: false, error: "draft_length must be short, medium or long" };
        set.draft_length = v as DraftLength; break;
      default: return { ok: false, error: `Unknown setting: ${key}` };
    }
  }
  if (!Object.keys(set).length) return { ok: false, error: "Nothing to change" };
  return { ok: true, set };
}
