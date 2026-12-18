-- Rollback of migration 260 (Desk "due today" reminder, task 641). Unschedules the cron job and drops the settings table (the recipients and on/off
-- choice are lost; notifications already sent stay). After this the route finds no table and sends nothing.
begin;
do $$ begin
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname = 'desk-due-today') then perform cron.unschedule('desk-due-today'); end if;
  end if;
end $$;
drop table if exists public.desk_due_today_settings;
commit;
