-- Rollback for migration 234 (task 659). Per-person allotments are lost; credits fall back to
-- the company-wide number (proration is app-side and keeps working from hr_employees.date_hired).
begin;
do $$
begin
  if exists (select 1 from cron.job where jobname = 'hr-whos-out-digest') then
    perform cron.unschedule('hr-whos-out-digest');
  end if;
end $$;
drop table if exists public.hr_whos_out_digests;
drop table if exists public.hr_leave_allotment_overrides;
commit;
