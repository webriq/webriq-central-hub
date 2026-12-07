-- Manual script 524: schedule the escalation cron (task 524). WRITTEN, NOT APPLIED. Run by the operator in the SQL editor AFTER
-- migration 228 is applied, the route is deployed, and `escalation_settings.go_live_date` is set (until then every run is a no-op).
--
-- The URL and secret are read from Supabase Vault at run time (names `app_base_url` and `cron_secret_key`, created by migration 171);
-- nothing is hardcoded here. Pattern: migration 171.
--   performance-escalation-daily    07:00 Mon-Fri Asia/Manila  = 23:00 UTC Sun-Thu   (the route also skips HR holidays)
--   performance-escalation-allhands every 10 minutes
--
-- Refuses to run when the Vault secrets are missing, or when 228 is not applied.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- select cron.unschedule('performance-escalation-daily');
-- select cron.unschedule('performance-escalation-allhands');
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.escalation_settings') is null then
    raise exception 'Script 524 needs migration 228 (escalation_settings) applied first';
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'app_base_url')
     or not exists (select 1 from vault.decrypted_secrets where name = 'cron_secret_key') then
    raise exception 'Script 524 needs the Vault secrets app_base_url and cron_secret_key (migration 171)';
  end if;
end $$;

create extension if not exists pg_cron cascade;
create extension if not exists pg_net cascade;

do $$
declare
  v_cmd text;
begin
  -- daily
  v_cmd := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/performance-escalation?scope=daily',
      body    := '{}'::jsonb,
      headers := jsonb_build_object(
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
        'content-type', 'application/json'
      )
    )
  $cmd$;
  if exists (select 1 from cron.job where jobname = 'performance-escalation-daily') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'performance-escalation-daily'), schedule := '0 23 * * 0-4', command := v_cmd);
  else
    perform cron.schedule('performance-escalation-daily', '0 23 * * 0-4', v_cmd);
  end if;

  -- all hands
  v_cmd := replace(v_cmd, 'scope=daily', 'scope=allhands');
  if exists (select 1 from cron.job where jobname = 'performance-escalation-allhands') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'performance-escalation-allhands'), schedule := '*/10 * * * *', command := v_cmd);
  else
    perform cron.schedule('performance-escalation-allhands', '*/10 * * * *', v_cmd);
  end if;
end $$;

commit;
