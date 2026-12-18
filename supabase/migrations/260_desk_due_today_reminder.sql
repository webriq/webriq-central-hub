-- Migration 260: Desk › the morning "due today" reminder (task 641)
--
-- What it does
--  1. desk_due_today_settings: a singleton (id boolean primary key, like 245's ticket_check_settings). enabled (default OFF), recipient_roles text[]
--     ('admins' | 'all_pm'; default none), recipient_profile_ids uuid[] (named people), last_run_at (the once-a-day claim), updated_by, updated_at. One row is seeded.
--  2. RLS: admins and super admins read and update (get_my_role()); no insert/delete policy; nothing for anon. The cron route writes last_run_at with the
--     service role. No SECURITY DEFINER function, so no revoke/grant pair is needed.
--  3. pg_cron job `desk-due-today`, EVERY DAY 08:00 Asia/Manila = 00:00 UTC ('0 0 * * *'), weekends included. URL and secret come from Supabase Vault at run
--     time (`app_base_url`, `cron_secret_key`, migration 171), the same secrets as 238 and 245; nothing is hardcoded. The command does nothing (quietly) if a secret is deleted later. GUARDED: if pg_cron or the Vault
--     secrets are missing this step is SKIPPED with a NOTICE (the migration never aborts on it). After applying, check
--     `select jobname, schedule from cron.job where jobname = 'desk-due-today';` (a skipped schedule is otherwise silent).
--  notifications.event_type has no CHECK, so 'desk_due_today' needs nothing.
--  Code degrades until this is applied: the route reads the settings, gets 42P01 and sends nothing; Settings shows "Needs migration 260".
-- Needs 001, profiles, get_my_role(). WRITTEN, NOT APPLIED.
--
-- Rollback: supabase/rollbacks/260_down.sql (unschedules the job and drops the table).

begin;

do $$
begin
  if to_regclass('public.profiles') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 260 needs profiles and get_my_role()';
  end if;
end $$;

-- ── 1. Settings ───────────────────────────────────────────────────────────────
create table if not exists public.desk_due_today_settings (
  id                    boolean primary key default true check (id),
  enabled               boolean not null default false,
  recipient_roles       text[] not null default '{}'
                          check (recipient_roles <@ array['admins', 'all_pm']),
  recipient_profile_ids uuid[] not null default '{}'
                          check (cardinality(recipient_profile_ids) <= 50),
  last_run_at           timestamptz,
  updated_by            uuid references public.profiles(id) on delete set null,
  updated_at            timestamptz not null default now()
);
insert into public.desk_due_today_settings (id) values (true) on conflict (id) do nothing;

-- ── 2. RLS ────────────────────────────────────────────────────────────────────
alter table public.desk_due_today_settings enable row level security;
revoke all on public.desk_due_today_settings from public, anon, authenticated;
grant select, update on public.desk_due_today_settings to authenticated;
grant all on public.desk_due_today_settings to service_role;
drop policy if exists desk_due_today_settings_admin_read on public.desk_due_today_settings;
create policy desk_due_today_settings_admin_read on public.desk_due_today_settings for select to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin'));
drop policy if exists desk_due_today_settings_admin_update on public.desk_due_today_settings;
create policy desk_due_today_settings_admin_update on public.desk_due_today_settings for update to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin'))
  with check ((select get_my_role()) in ('admin', 'super_admin'));

-- ── 3. Cron (guarded: never aborts) ───────────────────────────────────────────
do $$
declare
  cmd text := $cmd$
    select net.http_post(
      url     := s.url || '/api/cron/desk-due-today',
      body    := '{}'::jsonb,
      headers := jsonb_build_object('x-cron-secret', s.secret, 'content-type', 'application/json')
    )
    from (select (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') as url,
                 (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key') as secret) s
    where s.url is not null and s.secret is not null
  $cmd$;
  has_secrets boolean := false;
begin
  if to_regclass('cron.job') is null then
    raise notice 'Migration 260: pg_cron is not installed; desk-due-today NOT scheduled (schedule it once pg_cron is available).';
    return;
  end if;
  if to_regclass('vault.decrypted_secrets') is not null then
    execute $q$select exists (select 1 from vault.decrypted_secrets where name = 'app_base_url')
                  and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret_key')$q$ into has_secrets;
  end if;
  if not has_secrets then
    raise notice 'Migration 260: Vault secrets app_base_url / cron_secret_key missing; desk-due-today NOT scheduled.';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'desk-due-today') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'desk-due-today'), schedule := '0 0 * * *', command := cmd);
  else
    perform cron.schedule('desk-due-today', '0 0 * * *', cmd);
  end if;
end $$;

commit;
