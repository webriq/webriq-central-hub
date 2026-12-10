// Task 524 — pure validation of the Settings PATCH bodies for escalation_rules and escalation_settings (the routes add the profile lookup).
import { RISK_LEVELS, type RiskLevel } from "@/lib/scorecard/escalation";
import { parseAddressList, type EmailRecipients } from "./email-test";
import { RECIPIENT_ROLES, TICKET_PM_FALLBACK_MODES, type Channel, type EmailMode, type RecipientRole, type TicketPmFallbackMode } from "./plan";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNELS: readonly Channel[] = ["in_app", "email"];
const MODES: readonly EmailMode[] = ["off", "dry_run", "live"];
export const MAX_NAMED_PEOPLE = 50;
export const MAX_SEND_CAP = 1000;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export type RulePatch = { level: RiskLevel; recipient_roles?: RecipientRole[]; recipient_profile_ids?: string[]; channels?: Channel[]; is_active?: boolean };
export type SettingsPatch = {
  go_live_date?: string | null; email_mode?: EmailMode; email_send_cap?: number;
  /** Task 592 (migration 232). */
  ticket_pm_fallback?: TicketPmFallbackMode; ticket_pm_fallback_profile_ids?: string[];
  /** Task 614 (migration 240). */
  email_recipients?: EmailRecipients; email_only_to?: string[];
};

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? [...new Set(v as string[])] : null);

export function validateRulePatch(body: unknown): Result<RulePatch> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.level !== "string" || !(RISK_LEVELS as readonly string[]).includes(b.level)) return { ok: false, error: "level must be stale, high_risk, critical, overdue or all_hands" };
  const out: RulePatch = { level: b.level as RiskLevel };
  if ("recipient_roles" in b) {
    const v = strings(b.recipient_roles);
    if (!v || !v.every((r) => (RECIPIENT_ROLES as readonly string[]).includes(r))) return { ok: false, error: `recipient_roles must be a list of ${RECIPIENT_ROLES.join(", ")}` };
    out.recipient_roles = v as RecipientRole[];
  }
  if ("recipient_profile_ids" in b) {
    const v = strings(b.recipient_profile_ids);
    if (!v || !v.every((id) => UUID.test(id))) return { ok: false, error: "recipient_profile_ids must be a list of profile ids" };
    if (v.length > MAX_NAMED_PEOPLE) return { ok: false, error: `at most ${MAX_NAMED_PEOPLE} named people` };
    out.recipient_profile_ids = v.map((id) => id.toLowerCase());
  }
  if ("channels" in b) {
    const v = strings(b.channels);
    if (!v || !v.every((c) => (CHANNELS as readonly string[]).includes(c))) return { ok: false, error: "channels must be a list of in_app, email" };
    out.channels = v as Channel[];
  }
  if ("is_active" in b) {
    if (typeof b.is_active !== "boolean") return { ok: false, error: "is_active must be true or false" };
    out.is_active = b.is_active;
  }
  if (Object.keys(out).length === 1) return { ok: false, error: "nothing to change" };
  return { ok: true, value: out };
}

export function validateSettingsPatch(body: unknown): Result<SettingsPatch> {
  const b = (body ?? {}) as Record<string, unknown>;
  const out: SettingsPatch = {};
  if ("go_live_date" in b) {
    const d = b.go_live_date;
    if (d !== null && !(typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d)) {
      return { ok: false, error: "go_live_date must be a date (YYYY-MM-DD) or null" };
    }
    out.go_live_date = d as string | null;
  }
  if ("email_mode" in b) {
    if (typeof b.email_mode !== "string" || !(MODES as readonly string[]).includes(b.email_mode)) return { ok: false, error: "email_mode must be off, dry_run or live" };
    out.email_mode = b.email_mode as EmailMode;
  }
  if ("email_send_cap" in b) {
    const n = b.email_send_cap;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > MAX_SEND_CAP) return { ok: false, error: `email_send_cap must be a whole number from 0 to ${MAX_SEND_CAP}` };
    out.email_send_cap = n;
  }
  if ("ticket_pm_fallback" in b) {
    if (typeof b.ticket_pm_fallback !== "string" || !(TICKET_PM_FALLBACK_MODES as readonly string[]).includes(b.ticket_pm_fallback)) return { ok: false, error: "ticket_pm_fallback must be all_pm, none or named" };
    out.ticket_pm_fallback = b.ticket_pm_fallback as TicketPmFallbackMode;
  }
  if ("ticket_pm_fallback_profile_ids" in b) {
    const v = strings(b.ticket_pm_fallback_profile_ids);
    if (!v || !v.every((id) => UUID.test(id))) return { ok: false, error: "ticket_pm_fallback_profile_ids must be a list of profile ids" };
    if (v.length > MAX_NAMED_PEOPLE) return { ok: false, error: `at most ${MAX_NAMED_PEOPLE} named people` };
    out.ticket_pm_fallback_profile_ids = [...new Set(v.map((id) => id.toLowerCase()))];
  }
  if ("email_recipients" in b) {
    if (b.email_recipients !== "normal" && b.email_recipients !== "only") return { ok: false, error: "email_recipients must be normal or only" };
    out.email_recipients = b.email_recipients;
  }
  if ("email_only_to" in b) {
    const v = parseAddressList(b.email_only_to);
    if (!v.ok) return { ok: false, error: v.error };
    out.email_only_to = v.list;
  }
  // Task 614: "only these addresses" needs at least one, sent with it (a partial patch can't rely on the stored list).
  if (out.email_recipients === "only" && !out.email_only_to?.length) return { ok: false, error: "Add at least one email address, or choose the normal recipients" };
  if (out.ticket_pm_fallback === "named" && out.ticket_pm_fallback_profile_ids?.length === 0) return { ok: false, error: "Pick at least one person, or choose All PMs or Nobody" };
  if (Object.keys(out).length === 0) return { ok: false, error: "nothing to change" };
  return { ok: true, value: out };
}
