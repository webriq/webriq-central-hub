-- Rollback for migration 250 (task 628, Desk scheduled replies). Scheduled rows are lost (mail already sent stays sent). Revert the code first
-- (the Schedule button and routes), otherwise they answer 409 not_migrated until it is re-applied. Idempotent.
begin;

do $$
begin
  if to_regclass('cron.job') is not null then
    if exists (select 1 from cron.job where jobname = 'desk-scheduled-replies') then
      perform cron.unschedule('desk-scheduled-replies');
    end if;
  end if;
end $$;

drop table if exists public.desk_scheduled_replies; -- drops its policies, indexes and the guard trigger with it
drop function if exists public.desk_scheduled_replies_guard();

commit;
