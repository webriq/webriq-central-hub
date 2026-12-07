-- Migration 228: escalation ladder storage (task 524, Team Performance D10 / R10 / R15)
--
-- What it does
--  1. `tasks.risk_level` / `tasks.risk_raised_at` and `inbox.risk_level` / `inbox.risk_raised_at`: the separate risk level the
--     escalation cron computes (stale < high_risk < critical < overdue < all_hands). It never touches `priority`.
--     `escalation_keep_risk` (BEFORE INSERT and BEFORE UPDATE OF risk_level, risk_raised_at, both tables) discards a direct session
--     write (current_user authenticated / anon): PMs and admins are on the scored team and must not clear their own risk. service_role
--     (the cron route, adminClient) is trusted. Same pattern as 218's inbox_keep_first_response.
--  2. `escalation_rules`: who is told at each level, editable in Settings (admin / super_admin write, staff read).
--       recipient_roles       assignees | project_owner_pm | assigned_pm | all_pm | all_developers
--       recipient_profile_ids named people (extra recipients, e.g. leadership)
--       channels              in_app | email
--     Seed (Allen, 2026-12-04): every level -> the item's assignees + assigned PM(s), in_app + email; `all_hands` adds all_pm.
--     Seeded `on conflict do nothing`: an admin's later edit survives a re-run. Inbox tickets have no assignee or project: for a ticket
--     `assignees` means the distinct staff authors of messages on the thread (inbox_messages.author_type 'staff', any visibility), and
--     `assigned_pm` / `project_owner_pm` reach nobody. Ticket levels should get a named person (e.g. the desk lead) in Settings.
--  3. `escalation_settings` (one row): `go_live_date` (null = escalation OFF, nothing runs), `email_mode` (off | dry_run | live,
--     default off) and `email_send_cap` (default 30: a run that would send more emails than the cap sends none and logs it).
--     Admin / super_admin write, staff read. Ships with go_live_date NULL and email_mode off: applying this migration changes nothing.
--  4. `escalation_log`: one row per raise, digest, email and cap hit (service_role writes; admin / super_admin / pm read).
--     `status` ('ok' | 'failed') marks a raise whose alert could not be delivered (the cron reverts the level so the next run re-raises).
--     A `digest` row is the claim for one recipient's overdue digest for one Manila day: the partial unique index
--     escalation_log_digest_once (recipient_id, digest_day) lets only one of two overlapping daily runs send it.
--
-- No cron schedule here (pg_cron reads the URL and secret from Vault): `supabase/manual/524-escalation-cron.sql`.
-- Needs tasks, inbox (147), profiles and get_my_role() (026). Independent of every other pending migration.
-- WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists escalation_keep_risk_insert on public.tasks;
-- drop trigger if exists escalation_keep_risk_update on public.tasks;
-- drop trigger if exists escalation_keep_risk_insert on public.inbox;
-- drop trigger if exists escalation_keep_risk_update on public.inbox;
-- drop function if exists public.escalation_keep_risk();
-- drop table if exists public.escalation_log;
-- drop table if exists public.escalation_settings;
-- drop table if exists public.escalation_rules;
-- alter table public.tasks drop column if exists risk_level, drop column if exists risk_raised_at;
-- alter table public.inbox drop column if exists risk_level, drop column if exists risk_raised_at;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.tasks') is null or to_regclass('public.inbox') is null then
    raise exception 'Migration 228 needs the tasks and inbox tables';
  end if;
  if to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 228 needs get_my_role() (migration 026)';
  end if;
end $$;

-- ── 1. Risk columns ───────────────────────────────────────────────────────────
alter table public.tasks
  add column if not exists risk_level text check (risk_level in ('stale', 'high_risk', 'critical', 'overdue', 'all_hands')),
  add column if not exists risk_raised_at timestamptz;
alter table public.inbox
  add column if not exists risk_level text check (risk_level in ('stale', 'high_risk', 'critical', 'overdue', 'all_hands')),
  add column if not exists risk_raised_at timestamptz;

create index if not exists tasks_risk_level_idx on public.tasks (risk_level) where risk_level is not null;
create index if not exists inbox_risk_level_idx on public.inbox (risk_level) where risk_level is not null;

create or replace function public.escalation_keep_risk()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.risk_level := null;
      new.risk_raised_at := null;
    else
      new.risk_level := old.risk_level;
      new.risk_raised_at := old.risk_raised_at;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.escalation_keep_risk() from public, anon;
grant execute on function public.escalation_keep_risk() to authenticated, service_role;

drop trigger if exists escalation_keep_risk_insert on public.tasks;
create trigger escalation_keep_risk_insert before insert on public.tasks
  for each row when (new.risk_level is not null or new.risk_raised_at is not null)
  execute function public.escalation_keep_risk();
drop trigger if exists escalation_keep_risk_update on public.tasks;
create trigger escalation_keep_risk_update before update on public.tasks
  for each row when (new.risk_level is distinct from old.risk_level or new.risk_raised_at is distinct from old.risk_raised_at)
  execute function public.escalation_keep_risk();
drop trigger if exists escalation_keep_risk_insert on public.inbox;
create trigger escalation_keep_risk_insert before insert on public.inbox
  for each row when (new.risk_level is not null or new.risk_raised_at is not null)
  execute function public.escalation_keep_risk();
drop trigger if exists escalation_keep_risk_update on public.inbox;
create trigger escalation_keep_risk_update before update on public.inbox
  for each row when (new.risk_level is distinct from old.risk_level or new.risk_raised_at is distinct from old.risk_raised_at)
  execute function public.escalation_keep_risk();

-- ── 2. escalation_rules ───────────────────────────────────────────────────────
create table if not exists public.escalation_rules (
  level text primary key check (level in ('stale', 'high_risk', 'critical', 'overdue', 'all_hands')),
  recipient_roles text[] not null default '{}'
    check (recipient_roles <@ array['assignees', 'project_owner_pm', 'assigned_pm', 'all_pm', 'all_developers']::text[]),
  recipient_profile_ids uuid[] not null default '{}',
  channels text[] not null default '{}' check (channels <@ array['in_app', 'email']::text[]),
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

alter table public.escalation_rules enable row level security;
revoke all on table public.escalation_rules from anon;

drop policy if exists escalation_rules_staff_read on public.escalation_rules;
create policy escalation_rules_staff_read on public.escalation_rules for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));
drop policy if exists escalation_rules_admin_write on public.escalation_rules;
create policy escalation_rules_admin_write on public.escalation_rules for all to authenticated
  using (get_my_role() in ('admin', 'super_admin'))
  with check (get_my_role() in ('admin', 'super_admin'));

insert into public.escalation_rules (level, recipient_roles, channels) values
  ('stale', array['assignees', 'assigned_pm'], array['in_app', 'email']),
  ('high_risk', array['assignees', 'assigned_pm'], array['in_app', 'email']),
  ('critical', array['assignees', 'assigned_pm'], array['in_app', 'email']),
  ('overdue', array['assignees', 'assigned_pm'], array['in_app', 'email']),
  ('all_hands', array['assignees', 'assigned_pm', 'all_pm'], array['in_app', 'email'])
on conflict (level) do nothing;

-- ── 3. escalation_settings (single row) ───────────────────────────────────────
create table if not exists public.escalation_settings (
  id boolean primary key default true check (id),
  go_live_date date,
  email_mode text not null default 'off' check (email_mode in ('off', 'dry_run', 'live')),
  email_send_cap int not null default 30 check (email_send_cap >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

alter table public.escalation_settings enable row level security;
revoke all on table public.escalation_settings from anon;

drop policy if exists escalation_settings_staff_read on public.escalation_settings;
create policy escalation_settings_staff_read on public.escalation_settings for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));
drop policy if exists escalation_settings_admin_write on public.escalation_settings;
create policy escalation_settings_admin_write on public.escalation_settings for all to authenticated
  using (get_my_role() in ('admin', 'super_admin'))
  with check (get_my_role() in ('admin', 'super_admin'));

insert into public.escalation_settings (id) values (true) on conflict (id) do nothing;

-- ── 4. escalation_log ─────────────────────────────────────────────────────────
create table if not exists public.escalation_log (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  scope text not null check (scope in ('daily', 'allhands')),
  kind text not null check (kind in ('raise', 'digest', 'email', 'cap_exceeded', 'run')),
  entity_type text check (entity_type in ('task', 'inbox')),
  entity_id uuid,
  old_level text,
  new_level text,
  recipient_ids uuid[] not null default '{}',
  channels text[] not null default '{}',
  email_mode text,
  dry_run boolean not null default false,
  status text not null default 'ok' check (status in ('ok', 'failed')),
  recipient_id uuid,
  digest_day date,
  detail jsonb not null default '{}'::jsonb,
  check (kind <> 'digest' or (recipient_id is not null and digest_day is not null))
);
create unique index if not exists escalation_log_digest_once on public.escalation_log (recipient_id, digest_day) where kind = 'digest';
create index if not exists escalation_log_run_at_idx on public.escalation_log (run_at desc);
create index if not exists escalation_log_entity_idx on public.escalation_log (entity_type, entity_id);

alter table public.escalation_log enable row level security;
revoke all on table public.escalation_log from anon;
revoke insert, update, delete on table public.escalation_log from authenticated;

drop policy if exists escalation_log_staff_read on public.escalation_log;
create policy escalation_log_staff_read on public.escalation_log for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm'));

commit;
