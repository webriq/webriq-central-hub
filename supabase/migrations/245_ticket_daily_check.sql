-- Migration 245: Desk › Tickets daily check (task 625)
--
-- What it does
--  1. ticket_check_settings: a singleton (id boolean primary key, like 235's desk_triage_settings). enabled (default OFF), run_days ('weekdays'|'daily'),
--     stale_days (3), on_hold_days (7), checks jsonb (one boolean per switchable check), ai_suggestions (on), recipient_roles text[]
--     (assignees | project_pm | all_pm | admins; default assignees + project_pm + admins), recipient_profile_ids uuid[] (named people),
--     last_run_at (the once-a-day claim, as 238's last_digest_at), updated_by, updated_at. One row is seeded.
--  2. RLS: admins and super admins read and update (get_my_role()); no insert/delete policy; nothing for anon. The cron route writes last_run_at
--     with the service role.
--  3. pg_cron job `ticket-daily-check`, EVERY DAY 05:00 Asia/Manila = 21:00 UTC the day before ('0 21 * * *'). "Run on: Mon-Fri" is gated in
--     code (run_days = 'weekdays' skips Saturday and Sunday in Manila), so "every day" works without touching the job. URL and secret come from
--     Supabase Vault at run time (`app_base_url`, `cron_secret_key`, migration 171), the same command as 238; nothing is hardcoded. GUARDED: if
--     pg_cron or the Vault secrets are missing this step is SKIPPED with a NOTICE (the migration never aborts on it). After applying, check
--     `select jobname, schedule from cron.job where jobname = 'ticket-daily-check';` (a skipped schedule is otherwise silent).
--  4. LLM layer `ticket_check`: added to both orchestration_layer CHECKs (235's list + ticket_check) and a llm_config row copied from the active
--     email_triage row (provider and model; no model id written here), else from the active classification row. A re-run never overwrites an
--     admin's change. The call goes through getLanguageModel, so the OpenRouter reasoning-off default (task 617) applies.
--  No SECURITY DEFINER function, so no revoke/grant pair is needed. notifications.event_type has no CHECK, so 'ticket_daily_check' needs nothing.
--  Code degrades until this is applied: the route reads the settings, gets 42P01 and sends nothing; Settings shows "Needs migration 245".
-- Needs 001 (llm_config, llm_invocation_logs), 147 (profiles/tickets), get_my_role(). 235 is NOT required. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- do $$ begin if to_regclass('cron.job') is not null then if exists (select 1 from cron.job where jobname = 'ticket-daily-check') then perform cron.unschedule('ticket-daily-check'); end if; end if; end $$;
-- drop table if exists public.ticket_check_settings;
-- delete from public.llm_config where orchestration_layer = 'ticket_check';
-- alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
-- alter table public.llm_config add constraint llm_config_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate','email_triage'));
-- alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
-- alter table public.llm_invocation_logs add constraint llm_invocation_logs_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate','email_triage')) not valid;
-- ────────────────────────────────────────────────────────────────────────────
-- (Rolling back keeps any logged ticket_check rows: the restored logs CHECK is NOT VALID, so old rows stay and new ones are refused.)

begin;

do $$
begin
  if to_regclass('public.llm_config') is null or to_regclass('public.llm_invocation_logs') is null then
    raise exception 'Migration 245 needs llm_config and llm_invocation_logs (migration 001)';
  end if;
  if to_regclass('public.profiles') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 245 needs profiles and get_my_role()';
  end if;
end $$;

-- ── 1. Settings ───────────────────────────────────────────────────────────────
create table if not exists public.ticket_check_settings (
  id                    boolean primary key default true check (id),
  enabled               boolean not null default false,
  run_days              text not null default 'weekdays' check (run_days in ('weekdays', 'daily')),
  stale_days            integer not null default 3 check (stale_days between 1 and 60),
  on_hold_days          integer not null default 7 check (on_hold_days between 1 and 90),
  checks                jsonb not null default '{"unassigned":true,"no_severity":true,"overdue":true,"no_due":true,"stale":true,"on_hold_long":true}'::jsonb
                          check (jsonb_typeof(checks) = 'object'),
  ai_suggestions        boolean not null default true,
  recipient_roles       text[] not null default array['assignees', 'project_pm', 'admins']
                          check (recipient_roles <@ array['assignees', 'project_pm', 'all_pm', 'admins']),
  recipient_profile_ids uuid[] not null default '{}',
  last_run_at           timestamptz,
  updated_by            uuid references public.profiles(id) on delete set null,
  updated_at            timestamptz not null default now()
);
insert into public.ticket_check_settings (id) values (true) on conflict (id) do nothing;

-- ── 2. RLS ────────────────────────────────────────────────────────────────────
alter table public.ticket_check_settings enable row level security;
revoke all on public.ticket_check_settings from public, anon, authenticated;
grant select, update on public.ticket_check_settings to authenticated;
grant all on public.ticket_check_settings to service_role;
drop policy if exists ticket_check_settings_admin_read on public.ticket_check_settings;
create policy ticket_check_settings_admin_read on public.ticket_check_settings for select to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin'));
drop policy if exists ticket_check_settings_admin_update on public.ticket_check_settings;
create policy ticket_check_settings_admin_update on public.ticket_check_settings for update to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin'))
  with check ((select get_my_role()) in ('admin', 'super_admin'));

-- ── 3. Cron (guarded: never aborts) ───────────────────────────────────────────
do $$
declare
  cmd text := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/ticket-daily-check',
      body    := '{}'::jsonb,
      headers := jsonb_build_object(
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
        'content-type', 'application/json'
      )
    )
  $cmd$;
  has_secrets boolean := false;
begin
  if to_regclass('cron.job') is null then
    raise notice 'Migration 245: pg_cron is not installed; ticket-daily-check NOT scheduled (schedule it once pg_cron is available).';
    return;
  end if;
  if to_regclass('vault.decrypted_secrets') is not null then
    execute $q$select exists (select 1 from vault.decrypted_secrets where name = 'app_base_url')
                  and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret_key')$q$ into has_secrets;
  end if;
  if not has_secrets then
    raise notice 'Migration 245: Vault secrets app_base_url / cron_secret_key missing; ticket-daily-check NOT scheduled.';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'ticket-daily-check') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'ticket-daily-check'), schedule := '0 21 * * *', command := cmd);
  else
    perform cron.schedule('ticket-daily-check', '0 21 * * *', cmd);
  end if;
end $$;

-- ── 4. LLM layer ──────────────────────────────────────────────────────────────
alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
alter table public.llm_config
  add constraint llm_config_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate',
      'email_triage','ticket_check'
    ));

alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
alter table public.llm_invocation_logs
  add constraint llm_invocation_logs_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate',
      'email_triage','ticket_check'
    )) not valid;

-- Same provider and model as the email_triage layer (the fast triage model); without it, as classification. An admin can point it elsewhere
-- later; a re-run never overwrites that.
insert into public.llm_config (orchestration_layer, provider, model_id, max_tokens, temperature, is_active, notes)
select 'ticket_check', c.provider, c.model_id, 1024, 0, true,
       'Fast model: suggests a severity and a one-line "what is needed" for flagged tickets in the daily ticket check (task 625). Copied from email_triage.'
from public.llm_config c
where c.is_active and c.orchestration_layer in ('email_triage', 'classification')
order by (c.orchestration_layer = 'email_triage') desc
limit 1
on conflict (orchestration_layer) do nothing;

commit;
