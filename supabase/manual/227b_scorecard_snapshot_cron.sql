-- 227b (task 529) — MANUAL: schedule the daily Team Performance snapshot. Run it yourself in the Supabase SQL editor AFTER
-- migration 227 is applied AND the code with POST /api/cron/scorecard-snapshot is deployed.
--
-- WHAT IT DOES: one pg_cron job, `scorecard-daily-snapshot`, at 16:05 UTC every day = 00:05 Asia/Manila (Manila has no DST). It POSTs
-- to <app_base_url>/api/cron/scorecard-snapshot with the `x-cron-secret` header. URL and secret are read from Supabase Vault at run
-- time (`app_base_url`, `cron_secret_key`, the same secrets migration 171's StackShift jobs use); nothing is hard-coded here.
-- The route writes yesterday's (Manila) `day` rows and, once a quarter's D15 window has closed, that quarter's frozen rows. It is
-- idempotent, so a manual re-run or a retry the same day changes nothing.
-- Re-running this script re-points the existing job (cron.alter_job) instead of adding a second one.
--
-- Fail-loud: aborts if migration 227 is missing, if pg_cron / pg_net / the Vault secrets are missing, or if the job wasn't created.
--
-- Optional first run (instead of waiting for 00:05): call the route once as an admin / pm session, or
--   select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/scorecard-snapshot',
--                        body := '{}'::jsonb,
--                        headers := jsonb_build_object('x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
--                                                      'content-type', 'application/json'));
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- select cron.unschedule('scorecard-daily-snapshot');
-- ────────────────────────────────────────────────────────────────────────────

do $$
declare
  v_cmd text := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/scorecard-snapshot',
      body    := '{}'::jsonb,
      headers := jsonb_build_object(
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
        'content-type', 'application/json'
      )
    )
  $cmd$;
begin
  if to_regclass('public.scorecard_snapshots') is null then
    raise exception '227b: apply migration 227 (scorecard_snapshots) first';
  end if;
  if to_regclass('cron.job') is null or to_regnamespace('net') is null then
    raise exception '227b: pg_cron and pg_net must be enabled (migration 171 enables them)';
  end if;
  if (select count(*) from vault.decrypted_secrets where name in ('app_base_url', 'cron_secret_key')) <> 2 then
    raise exception '227b: Vault secrets app_base_url and cron_secret_key must both exist (see migration 171)';
  end if;

  if exists (select 1 from cron.job where jobname = 'scorecard-daily-snapshot') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'scorecard-daily-snapshot'), schedule := '5 16 * * *', command := v_cmd);
  else
    perform cron.schedule('scorecard-daily-snapshot', '5 16 * * *', v_cmd);
  end if;

  if not exists (select 1 from cron.job where jobname = 'scorecard-daily-snapshot' and schedule = '5 16 * * *') then
    raise exception '227b: job scorecard-daily-snapshot was not created as expected';
  end if;
end $$;
