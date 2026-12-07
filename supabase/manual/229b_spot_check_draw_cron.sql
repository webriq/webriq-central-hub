-- 229b (task 525) — MANUAL: the pg_cron job that draws the monthly spot-check. Fail-loud: it raises (and schedules nothing)
-- unless the job exists afterwards. Needs migration 229 applied and the Vault secrets `app_base_url` and `cron_secret_key`
-- (the same ones migrations 122 / 148 / 171 use; they already exist in production).
--
-- WHAT IT DOES: job `spot-check-draw`, every day at 16:30 UTC (= 00:30 Manila), POST {app_base_url}/api/cron/spot-check-draw with
-- `x-cron-secret`. pg_cron cannot say "the last day of the month", so the ROUTE decides: called by cron without `?month=` it
-- returns {"skipped":"not the 1st (Manila)"} on every day except the 1st, where it draws the previous month. The draw is idempotent
-- (an already-drawn month returns the stored sample), so a double call is harmless. Never hard-code the URL or the secret here.
--
-- Run in the Supabase SQL editor after migration 229. Idempotent (re-running replaces the job's command).
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- select cron.unschedule('spot-check-draw');
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.spot_checks') is null then
    raise exception '229b: apply migration 229 first (public.spot_checks missing)';
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'app_base_url')
     or not exists (select 1 from vault.decrypted_secrets where name = 'cron_secret_key') then
    raise exception '229b: Vault secrets app_base_url / cron_secret_key are missing';
  end if;
end $$;

create extension if not exists pg_cron cascade;
create extension if not exists pg_net cascade;

do $$
declare
  v_cmd text := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/spot-check-draw',
      body    := '{}'::jsonb,
      headers := jsonb_build_object(
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
        'content-type', 'application/json'
      )
    )
  $cmd$;
begin
  if exists (select 1 from cron.job where jobname = 'spot-check-draw') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'spot-check-draw'), schedule := '30 16 * * *', command := v_cmd);
  else
    perform cron.schedule('spot-check-draw', '30 16 * * *', v_cmd);
  end if;
end $$;

-- Fail-loud: the job must exist with the expected schedule and no hard-coded secret.
do $$
begin
  if not exists (select 1 from cron.job where jobname = 'spot-check-draw' and schedule = '30 16 * * *' and command like '%vault.decrypted_secrets%') then
    raise exception '229b: the spot-check-draw job was not created as expected';
  end if;
end $$;

commit;
