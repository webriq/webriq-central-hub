-- Migration 255: separate switches for AI priority and mood alerts in Desk triage (task 630)
--
-- What it does
--  Adds two boolean columns to `desk_triage_settings` (migration 235, one row):
--    ai_priority  true = in Live a new ticket gets the AI's severity as its priority (today's behaviour);
--                 false = the answer is stored and shown, the priority is left alone (Normal for email, the help desk's own for StackShift)
--    mood_alerts  true = Live alerts the customer's PMs (in-app + email) about an upset client (today's behaviour);
--                 false = no alert (the mood is still stored and shown)
--  Both default to true, so nothing changes at release. Filtering non-tickets stays tied to the mode and the threshold.
--  Affects new tickets only: no existing priority or alert is changed.
--
-- Idempotent (add column if not exists). No new policies: 235's admin-only update policy and staff read policy cover new columns.
-- The code works before this is applied (a missing column → the settings are re-read without it and both switches count as on, so Live keeps
-- working; the Settings screen shows the two switches disabled). Needs migration 235. APPLIED in production 2026-12-16.
--
-- ─── Rollback (verbatim; also supabase/rollbacks/255_down.sql) ───────────────
-- alter table public.desk_triage_settings drop column if exists mood_alerts;
-- alter table public.desk_triage_settings drop column if exists ai_priority;
-- ────────────────────────────────────────────────────────────────────────────

begin;
alter table public.desk_triage_settings add column if not exists ai_priority boolean not null default true;
alter table public.desk_triage_settings add column if not exists mood_alerts boolean not null default true;
commit;
