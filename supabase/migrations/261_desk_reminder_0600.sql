-- Migration 261: the Desk "due today" reminder runs at 06:00 Manila instead of 08:00 (task 643)
--
-- What it does
--  Changes ONLY the schedule of the existing pg_cron job `desk-due-today` (created by 260) from '0 0 * * *' (08:00 Asia/Manila = 00:00 UTC) to
--  '0 22 * * *' (06:00 Asia/Manila = 22:00 UTC the day before). cron.alter_job is called with the schedule only, so the command (and its Vault guard) is untouched.
--  The once-a-day claim (desk_due_today_settings.last_run_at, compared by Manila calendar day) needs no change: a 22:00 UTC run is already the next Manila day.
--  GUARDED: no pg_cron, or no `desk-due-today` job (260 skipped its cron step) -> a NOTICE and nothing else (the migration never aborts). Re-run safe: the same
--  schedule is set again. After applying, check `select jobname, schedule from cron.job where jobname = 'desk-due-today';`.
--  The 08:00 AI triage digest (238) is a different job and stays at 08:00.
-- Needs 260. WRITTEN, NOT APPLIED.
--
-- Rollback: supabase/rollbacks/261_down.sql (back to '0 0 * * *').

begin;

do $$
begin
  if to_regclass('cron.job') is null then
    raise notice 'Migration 261: pg_cron is not installed; the desk-due-today schedule was NOT changed.';
    return;
  end if;
  if not exists (select 1 from cron.job where jobname = 'desk-due-today') then
    raise notice 'Migration 261: no desk-due-today job (260 did not schedule it); nothing to change.';
    return;
  end if;
  perform cron.alter_job((select jobid from cron.job where jobname = 'desk-due-today'), schedule := '0 22 * * *');
end $$;

commit;
