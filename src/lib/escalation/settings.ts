// Task 524 / 592 — the escalation_settings row as the run reads it. Pure (run by settings.check.ts).
// Migration 232 adds ticket_pm_fallback / ticket_pm_fallback_profile_ids. Until it is applied, selecting them fails with 42703: the run then
// re-reads the original three columns (SETTINGS_COLS_LEGACY) and uses the default fallback, so the daily run keeps working.
import { DEFAULT_TICKET_PM_FALLBACK, TICKET_PM_FALLBACK_MODES, type EmailMode, type TicketPmFallback } from "./plan";

export type Settings = { go_live_date: string | null; email_mode: EmailMode; email_send_cap: number; ticket_pm_fallback: TicketPmFallback };

export const SETTINGS_COLS_LEGACY = "go_live_date, email_mode, email_send_cap";
export const SETTINGS_COLS = `${SETTINGS_COLS_LEGACY}, ticket_pm_fallback, ticket_pm_fallback_profile_ids`;
export const DEFAULT_SETTINGS: Settings = { go_live_date: null, email_mode: "off", email_send_cap: 30, ticket_pm_fallback: DEFAULT_TICKET_PM_FALLBACK };

type Row = {
  go_live_date?: string | null; email_mode?: EmailMode; email_send_cap?: number;
  ticket_pm_fallback?: string | null; ticket_pm_fallback_profile_ids?: string[] | null;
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
  };
}
