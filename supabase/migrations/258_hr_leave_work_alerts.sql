-- 258_hr_leave_work_alerts.sql  (task 661)
-- Renumbered from 240 on 2026-12-17: it shared 240 with 240_escalation_email_recipients.sql, which stopped `supabase db push`.
-- Already applied on tgjpky (the remote history records it as version 240); every statement is idempotent, so applying it
-- again as 258 changes nothing.
--
--   * hr_leave_work_alerts — which (leave, task/ticket) pairs the 07:00 "Work to reassign" alert
--     already reported. Each pair is reported at most twice: 'ahead' (first run the leave is inside
--     the 5-working-day window) and 'day_of' (first working day of the leave). Written after the
--     owner's notification is sent, so a failed send is retried on the next run.
--   No new cron: the existing hr-whos-out-digest job (migration 236) drives it.

create table if not exists public.hr_leave_work_alerts (
  leave_request_id uuid not null references public.hr_leave_requests(id) on delete cascade,
  item_kind text not null check (item_kind in ('task', 'ticket')),
  item_id uuid not null,
  alert_kind text not null check (alert_kind in ('ahead', 'day_of')),
  sent_on date not null,
  primary key (leave_request_id, item_kind, item_id, alert_kind)
);

alter table public.hr_leave_work_alerts enable row level security; -- no policies: service role only
grant select, insert, delete on public.hr_leave_work_alerts to service_role;
