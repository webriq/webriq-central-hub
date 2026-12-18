-- Rollback of migration 261 (Desk reminder at 06:00 Manila, task 643): the desk-due-today job goes back to '0 0 * * *' (08:00 Manila). Schedule only; the command is untouched.
begin;
do $$ begin
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname = 'desk-due-today') then
      perform cron.alter_job((select jobid from cron.job where jobname = 'desk-due-today'), schedule := '0 0 * * *');
    else
      raise notice 'Rollback 261: no desk-due-today job; nothing to change.';
    end if;
  end if;
end $$;
commit;
