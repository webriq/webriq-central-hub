-- Migration 240: who escalation emails go to (task 614, Team Performance escalation)
--
-- What it does
--  Adds two columns to the single `escalation_settings` row (migration 228), set in Settings › Escalation when the email mode is Live:
--    email_recipients text   'normal' (default) | 'only'
--    email_only_to    text[] the addresses used when email_recipients = 'only' (1 to 5; validated in the API, capped at 5 here)
--  'only' reuses task 613's test mode: still one email per person it was meant for, sent to these addresses and marked "[TEST for Name]".
--  The env var ESCALATION_EMAIL_TEST_TO, when valid, still wins over this setting (an emergency override). escalation_log never stores the
--  addresses (detail.test_to only).
--
-- Idempotent (add column if not exists; each check added only when missing). No new policies: 228's escalation_settings RLS (staff read,
-- admin / super_admin write) and grants cover new columns. The code works before this is applied (a missing column is read as 'normal'; the
-- Settings option is hidden with "Needs migration 240"). Needs migration 228. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- alter table public.escalation_settings drop constraint if exists escalation_settings_email_only_to_check;
-- alter table public.escalation_settings drop constraint if exists escalation_settings_email_recipients_check;
-- alter table public.escalation_settings drop column if exists email_only_to;
-- alter table public.escalation_settings drop column if exists email_recipients;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.escalation_settings') is null then
    raise exception 'Migration 240 needs escalation_settings (migration 228)';
  end if;
end $$;

alter table public.escalation_settings
  add column if not exists email_recipients text not null default 'normal',
  add column if not exists email_only_to text[] not null default '{}';

-- The checks are added separately so a re-run does not fail on an existing constraint.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.escalation_settings'::regclass and conname = 'escalation_settings_email_recipients_check'
  ) then
    alter table public.escalation_settings
      add constraint escalation_settings_email_recipients_check check (email_recipients in ('normal', 'only'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.escalation_settings'::regclass and conname = 'escalation_settings_email_only_to_check'
  ) then
    alter table public.escalation_settings
      add constraint escalation_settings_email_only_to_check check (coalesce(array_length(email_only_to, 1), 0) <= 5);
  end if;
end $$;

commit;
