// Task 524 / 592 — the escalation_settings row as the run reads it. Pure (run by settings.check.ts).
// Migration 232 adds ticket_pm_fallback / ticket_pm_fallback_profile_ids. Until it is applied, selecting them fails with 42703: the run then
// re-reads the original three columns (SETTINGS_COLS_LEGACY) and uses the default fallback, so the daily run keeps working.
// Task 614: migration 240 adds email_recipients / email_only_to. Until it is applied the run reads SETTINGS_COLS (42703) and uses 'normal'.
import { DEFAULT_TICKET_PM_FALLBACK, TICKET_PM_FALLBACK_MODES, type EmailMode, type TicketPmFallback } from "./plan";
import type { EmailRecipients } from "./email-test";

export type Settings = {
  go_live_date: string | null; email_mode: EmailMode; email_send_cap: number; ticket_pm_fallback: TicketPmFallback;
  email_recipients: EmailRecipients; email_only_to: string[];
};

export const SETTINGS_COLS_LEGACY = "go_live_date, email_mode, email_send_cap";
export const SETTINGS_COLS = `${SETTINGS_COLS_LEGACY}, ticket_pm_fallback, ticket_pm_fallback_profile_ids`;
export const SETTINGS_COLS_240 = `${SETTINGS_COLS}, email_recipients, email_only_to`;
export const DEFAULT_SETTINGS: Settings = { go_live_date: null, email_mode: "off", email_send_cap: 30, ticket_pm_fallback: DEFAULT_TICKET_PM_FALLBACK, email_recipients: "normal", email_only_to: [] };

type Row = {
  go_live_date?: string | null; email_mode?: EmailMode; email_send_cap?: number;
  ticket_pm_fallback?: string | null; ticket_pm_fallback_profile_ids?: string[] | null;
  email_recipients?: string | null; email_only_to?: string[] | null;
};

/** A row from either column set (or no row) → Settings. A missing or unknown fallback is the default (all_pm). */
export function parseSettingsRow(row: Row | null | undefined): Settings {
  if (!row) return DEFAULT_SETTINGS;
  const mode = (TICKET_PM_FALLBACK_MODES as readonly string[]).includes(row.ticket_pm_fallback ?? "") ? (row.ticket_pm_fallback as TicketPmFallback["mode"]) : "all_pm";
  const ids = Array.isArray(row.ticket_pm_fallback_profile_ids) ? row.ticket_pm_fallback_profile_ids.filter((x) => typeof x === "string") : [];
  return {
    go_live_date: row.go_live_date ?? null,
    email_mode: row.email_mode ?? "off",
    email_send_cap: row.email_send_cap ?? 30,
    ticket_pm_fallback: { mode, profileIds: mode === "named" ? ids : [] },
    // Task 614: a missing (before 240) or unknown value is 'normal'.
    email_recipients: row.email_recipients === "only" ? "only" : "normal",
    email_only_to: Array.isArray(row.email_only_to) ? row.email_only_to.filter((x) => typeof x === "string") : [],
  };
}
