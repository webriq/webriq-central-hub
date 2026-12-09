-- Migration 232: who is told about a Desk ticket when its customer has no PM (task 592, Team Performance escalation)
--
-- What it does
--  Adds two columns to the single `escalation_settings` row (migration 228):
--    ticket_pm_fallback             text  'all_pm' (default) | 'none' | 'named'
--    ticket_pm_fallback_profile_ids uuid[] the named people, used only when ticket_pm_fallback = 'named'
--  For a ticket, the "Assigned PMs" recipient role is the PMs on the ticket's customer's projects. When there are none, this setting decides:
--  every PM, nobody extra, or the named people. It applies only to levels whose rule includes assigned_pm.
--
-- Idempotent (add column if not exists). No new policies: 228's escalation_settings RLS (staff read, admin / super_admin write) and
-- grants cover new columns. The code works before this is applied (a missing column is read as 'all_pm'; the Settings control shows disabled).
-- Needs migration 228. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- alter table public.escalation_settings drop column if exists ticket_pm_fallback_profile_ids;
-- alter table public.escalation_settings drop column if exists ticket_pm_fallback;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.escalation_settings') is null then
    raise exception 'Migration 232 needs escalation_settings (migration 228)';
  end if;
end $$;

alter table public.escalation_settings
  add column if not exists ticket_pm_fallback text not null default 'all_pm',
  add column if not exists ticket_pm_fallback_profile_ids uuid[] not null default '{}';

-- The check is added separately so a re-run does not fail on an existing constraint.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.escalation_settings'::regclass and conname = 'escalation_settings_ticket_pm_fallback_check'
  ) then
    alter table public.escalation_settings
      add constraint escalation_settings_ticket_pm_fallback_check check (ticket_pm_fallback in ('all_pm', 'none', 'named'));
  end if;
end $$;

commit;
