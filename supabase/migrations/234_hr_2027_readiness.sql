-- 234_hr_2027_readiness.sql  (task 659 — WRITTEN, NOT APPLIED by the agent; operator pushes it)
--
--   * hr_leave_allotment_overrides — a per-person allotment for one period (beats the
--     company-wide number and new-hire proration; proration itself is computed in the app)
--   * hr_whos_out_digests          — one row per working day the "Who's out today" notice ran;
--                                    dedupes the cron and tells the approve route to send
--                                    "Also out today" for late same-day approvals
--   * pg_cron job hr-whos-out-digest at 07:00 Asia/Manila (Vault pattern from 077 / 165)

-- ─── Per-person allotment overrides ──────────────────────────────────────────
create table if not exists public.hr_leave_allotment_overrides (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  period_id uuid not null references public.hr_leave_allotment_periods(id) on delete cascade,
  days_allotted numeric(5,2) not null check (days_allotted >= 0),
  note text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (employee_id, period_id)
);

alter table public.hr_leave_allotment_overrides enable row level security;

drop policy if exists "hr_overrides_manager" on public.hr_leave_allotment_overrides;
create policy "hr_overrides_manager" on public.hr_leave_allotment_overrides for all to authenticated
  using (get_my_role() in ('super_admin', 'admin', 'hr'))
  with check (get_my_role() in ('super_admin', 'admin', 'hr'));
drop policy if exists "hr_overrides_self_read" on public.hr_leave_allotment_overrides;
create policy "hr_overrides_self_read" on public.hr_leave_allotment_overrides for select to authenticated
  using (get_my_role() <> 'client' and employee_id = public.hr_my_employee_id());
drop policy if exists "hr_overrides_reports_read" on public.hr_leave_allotment_overrides;
create policy "hr_overrides_reports_read" on public.hr_leave_allotment_overrides for select to authenticated
  using (public.hr_is_direct_report(employee_id));

grant select, insert, update, delete on public.hr_leave_allotment_overrides to authenticated, service_role;

-- ─── Daily "Who's out today" dedupe ──────────────────────────────────────────
create table if not exists public.hr_whos_out_digests (
  digest_date date primary key,
  leave_count int not null default 0,
  sent_at timestamptz not null default now()
);

alter table public.hr_whos_out_digests enable row level security; -- no policies: service role only
grant select, insert, update on public.hr_whos_out_digests to service_role;

-- ─── Daily cron: 23:00 UTC = 07:00 Asia/Manila (UTC+8, no DST) ───────────────
create extension if not exists supabase_vault cascade;

do $$
declare
  cmd text := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/hr/whos-out-digest',
      body    := '{}'::jsonb,
      headers := jsonb_build_object(
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
        'content-type', 'application/json'
      )
    )
  $cmd$;
begin
  if exists (select 1 from cron.job where jobname = 'hr-whos-out-digest') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'hr-whos-out-digest'), schedule := '0 23 * * *', command := cmd);
  else
    perform cron.schedule('hr-whos-out-digest', '0 23 * * *', cmd);
  end if;
end $$;
