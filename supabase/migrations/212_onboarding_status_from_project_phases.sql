-- Migration 212: projects.onboarding_status follows project_phases, not customer_phases (task 569)
--
-- Migration 109's recompute_onboarding_status() derives projects.onboarding_status ('completed' when the LAST phase is
-- completed) from customer_phases, and its trigger sits only on customer_phases. Since the task 429 cutover the app writes
-- project_phases (source = 'programme') and customer_phases has been dead since 2026-09-30, so the first project to complete
-- its last phase would never flip to 'completed'. This moves the function and the trigger onto project_phases.
--
-- Rules kept exactly as 109 / programme-status.ts (isProgrammeComplete): "last phase" = the programme row with the highest
-- position (ties: highest phase_number); 'completed' wins, then programme_started_at -> 'in_progress', then
-- scheduled_onboarding_start_at -> 'scheduled', else 'draft'; target_handover_at = COALESCE(started, scheduled) + 14 days.
-- Only source = 'programme' rows count (generic-engine milestones are not an onboarding programme). A permanently
-- skipped last phase does not complete the programme, as before.
--
-- Changes beyond the table swap:
--  * the final UPDATE is skipped when nothing changes (no write, no updated_at bump, so the backfill below is a no-op for
--    every project whose value is already right: production 2026-12-07 has 42 in_progress + 1 draft, no completed last phase).
--  * the trigger also fires on DELETE (removing a custom last phase changes which phase is last) and on position changes.
--  * the legacy customer_phases trigger and its function are dropped (nothing writes that table; task 431 drops it).
--  * recompute_onboarding_status() is SECURITY DEFINER and, in production, executable by PUBLIC/anon (109 never revoked).
--    Task 564 rule: revoke from public, anon; grant to authenticated, service_role. The trigger function is not SECURITY
--    DEFINER and is not callable as an RPC (returns trigger).
--
-- WRITTEN, NOT APPLIED. Apply needs Allen's explicit go. Idempotent (create or replace / drop if exists).
-- Degrades gracefully if applied before the code or after 431: the function only reads project_phases + projects.
--
-- ─── Rollback (verbatim; restores migration 109's function, trigger function and customer_phases trigger) ───
-- begin;
-- drop trigger if exists project_phases_recompute_onboarding_status_iu on public.project_phases;
-- drop trigger if exists project_phases_recompute_onboarding_status_d on public.project_phases;
-- drop function if exists public.trg_project_phases_recompute_onboarding_status();
-- create or replace function public.recompute_onboarding_status(p_project_id uuid)
-- returns void language plpgsql security definer set search_path = public as $fn$
-- declare
--   v_started timestamptz; v_scheduled timestamptz; v_last_phase_status text; v_status text; v_handover timestamptz;
-- begin
--   select programme_started_at, scheduled_onboarding_start_at into v_started, v_scheduled from projects where id = p_project_id;
--   select status into v_last_phase_status from customer_phases where project_id = p_project_id order by sort_order desc limit 1;
--   v_status := case
--     when v_last_phase_status = 'completed' then 'completed'
--     when v_started is not null then 'in_progress'
--     when v_scheduled is not null then 'scheduled'
--     else 'draft'
--   end;
--   v_handover := coalesce(v_started, v_scheduled) + interval '14 days';
--   update projects set onboarding_status = v_status, target_handover_at = v_handover where id = p_project_id;
-- end;
-- $fn$;
-- create or replace function public.trg_customer_phases_recompute_onboarding_status()
-- returns trigger language plpgsql as $fn$
-- begin
--   perform recompute_onboarding_status(new.project_id);
--   return new;
-- end;
-- $fn$;
-- drop trigger if exists customer_phases_recompute_onboarding_status on public.customer_phases;
-- create trigger customer_phases_recompute_onboarding_status after insert or update of status on public.customer_phases
--   for each row execute function public.trg_customer_phases_recompute_onboarding_status();
-- -- 109 had no revoke, so production's original ACL on recompute_onboarding_status was PUBLIC/anon execute; restore it only
-- -- if you really need the exact old state (not recommended, it is the 564 hole):
-- -- grant execute on function public.recompute_onboarding_status(uuid) to public, anon;
-- commit;
-- -- After a rollback the app is back to the broken state: nothing recomputes from project_phases (customer_phases is dead).
-- ────────────────────────────────────────────────────────────────────────────

begin;

create or replace function public.recompute_onboarding_status(p_project_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_started timestamptz;
  v_scheduled timestamptz;
  v_last_phase_status text;
  v_status text;
  v_handover timestamptz;
begin
  select programme_started_at, scheduled_onboarding_start_at
    into v_started, v_scheduled
    from projects
    where id = p_project_id;

  -- "Last" phase = programme row with the highest position, ties by phase_number
  -- (src/lib/programme/programme-status.ts inProgrammeOrder + isProgrammeComplete).
  select status into v_last_phase_status
    from project_phases
    where project_id = p_project_id and source = 'programme'
    order by coalesce(position, 0) desc, coalesce(phase_number, 0) desc
    limit 1;

  v_status := case
    when v_last_phase_status = 'completed' then 'completed'
    when v_started is not null then 'in_progress'
    when v_scheduled is not null then 'scheduled'
    else 'draft'
  end;

  v_handover := coalesce(v_started, v_scheduled) + interval '14 days';

  update projects
    set onboarding_status = v_status, target_handover_at = v_handover
    where id = p_project_id
      and (onboarding_status is distinct from v_status or target_handover_at is distinct from v_handover);
end;
$$;

revoke all on function public.recompute_onboarding_status(uuid) from public, anon;
grant execute on function public.recompute_onboarding_status(uuid) to authenticated, service_role;

create or replace function public.trg_project_phases_recompute_onboarding_status()
returns trigger
language plpgsql
as $$
begin
  perform public.recompute_onboarding_status(case when tg_op = 'DELETE' then old.project_id else new.project_id end);
  return null;
end;
$$;

drop trigger if exists project_phases_recompute_onboarding_status_iu on public.project_phases;
create trigger project_phases_recompute_onboarding_status_iu
  after insert or update of status, position, phase_number, source, project_id on public.project_phases
  for each row when (new.source = 'programme')
  execute function public.trg_project_phases_recompute_onboarding_status();

drop trigger if exists project_phases_recompute_onboarding_status_d on public.project_phases;
create trigger project_phases_recompute_onboarding_status_d
  after delete on public.project_phases
  for each row when (old.source = 'programme')
  execute function public.trg_project_phases_recompute_onboarding_status();

-- The legacy trigger on the frozen/dead table (no-op now that the function ignores customer_phases).
drop trigger if exists customer_phases_recompute_onboarding_status on public.customer_phases;
drop function if exists public.trg_customer_phases_recompute_onboarding_status();

-- Backfill: re-derive every project (no-op where already correct).
do $$
declare
  r record;
begin
  for r in select id from projects loop
    perform public.recompute_onboarding_status(r.id);
  end loop;
end $$;

commit;
