-- Migration 262: choose who receives the 08:00 AI triage digest (task 646)
--
-- What it does
--  Adds two columns to `desk_triage_settings` (migration 235, one row; 238 / 255 added columns the same way):
--    digest_recipient_roles        text[] NULL   'admins' | 'all_pm'. NULL = nobody has chosen yet = today's audience (every admin, super admin and PM).
--                                                An empty array with no people = an admin deliberately chose nobody: no digest is sent.
--    digest_recipient_profile_ids  uuid[] NOT NULL default '{}'   named people (at most 50). Written together with the roles; cleared by a reset.
--  Nothing changes at release: both columns start NULL / empty, so the digest keeps going to admins + all PMs until an admin picks in Settings › Desk triage.
--  The cron still skips deactivated users, clients and roles without desk.view_inbox, sends test-customer tickets only to the Test Users among the recipients,
--  and follows escalation email mode / test mode.
--
-- No new policies or grants: 235's staff read (desk.view_inbox) and admin / super_admin update cover new columns (as 255 relied on). No SECURITY DEFINER
-- function, so no revoke / grant pair. Idempotent (add column if not exists).
-- The code works before this is applied: a missing column (42703) → the run uses the default audience and still sends; Settings shows "Needs migration 262"
-- with the picker disabled. Needs migration 235. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim; also supabase/rollbacks/262_down.sql) ───────────────
-- alter table public.desk_triage_settings drop column if exists digest_recipient_profile_ids;
-- alter table public.desk_triage_settings drop column if exists digest_recipient_roles;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.desk_triage_settings') is null then
    raise exception 'Migration 262 needs desk_triage_settings (migration 235)';
  end if;
end $$;

alter table public.desk_triage_settings
  add column if not exists digest_recipient_roles text[]
    check (digest_recipient_roles <@ array['admins', 'all_pm']);
alter table public.desk_triage_settings
  add column if not exists digest_recipient_profile_ids uuid[] not null default '{}'
    check (cardinality(digest_recipient_profile_ids) <= 50);

commit;
