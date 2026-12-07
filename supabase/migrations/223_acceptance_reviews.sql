-- Migration 223: the client's outcome each time work leaves for_client_approval (task 523, Team Performance D4, D5, R5)
--
-- What it does
--  1. `acceptance_reviews`: one row per EXIT from for_client_approval of a task or filed ticket, linked to the exit's status_events row
--     (217, `exit_event_id` unique, so an exit is recorded once). Outcomes: accepted | accepted_minor | major_correction | new_request.
--     `return_reason` (not_as_instructed | client_changed | new_scope) is required if and only if the outcome is major_correction.
--     `submission_no` = the ordinal of that exit among the entity's exits (1 = first submission); it counts exits, not reviews, and is
--     computed by the guard trigger, so the inline path and the late POST agree.
--       first-pass ✓  accepted, accepted_minor      first-pass ✗, rework ✓ (D4)  major_correction + not_as_instructed
--       first-pass ✗, not rework   major_correction + client_changed | new_scope      excluded from both   new_request
--  2. RLS. Read: staff (admin, super_admin, pm, developer) for rows whose entity they can read, with 217's test-data rule. Insert:
--     admin, super_admin, pm (and Test Users, who act as pm on test data) only; the BEFORE INSERT guard then forces entity and submission_no from the exit event, stamps
--     recorded_by = auth.uid() and checks WHO: an admin, the person who made the exit (the inline path), or the project owner PM
--     (D5, the late record). No update or delete grant for anyone: an outcome is recorded once (a mistaken exit is NOT correctable
--     in 523; an admin "void" can come later).
--  3. `set_status_with_acceptance(entity_type, entity_id, status, outcome, return_reason, note, require_outcome)`, SECURITY INVOKER (the
--     caller's RLS and 214/216's guard judge the status write, as in 512's set_due_date): locks the row, updates the status (217's
--     trigger writes the exit event), then inserts the review linked to that event. With p_require_outcome it raises
--     `acceptance_required` when the work is leaving for_client_approval without an outcome. The route decides p_require_outcome
--     (effective role pm/admin AND the ACCEPTANCE_OUTCOME_REQUIRED switch, off until QA); with it off the status saves, the exit has no
--     review and shows up as "missing" (status_events exits without a review) for the project PM to record later.
--     An outcome sent for a status change that is not an exit is ignored. Checklist rows (kind = 'checklist') are never reviewed.
--  Nothing is added to tasks or tickets, so 214/216's tasks_guard_update / tickets guard are untouched. Missing exits start at 217's
--  apply date (status_events has no back-fill), so there is no flood of old exits.
--  Needs 217 (status_events, log_status_event) and 181 (get_my_is_test_user, is_test_project). WRITTEN, NOT APPLIED. Apply BEFORE
--  deploying the route change (the routes degrade on 42883 to a plain status update).
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop function if exists public.set_status_with_acceptance(text, uuid, text, text, text, text, boolean);
-- drop table if exists public.acceptance_reviews;
-- drop function if exists public.acceptance_reviews_guard();
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.status_events') is null then
    raise exception 'Migration 223 needs migration 217 (status_events)';
  end if;
  if to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.get_my_is_test_user()') is null
     or to_regprocedure('public.is_test_project(uuid)') is null then
    raise exception 'Migration 223 needs get_my_role() (026) and the test-data helpers (181)';
  end if;
  if to_regclass('public.project_members') is null or to_regclass('public.tasks') is null or to_regclass('public.tickets') is null then
    raise exception 'Migration 223 needs tasks, tickets and project_members';
  end if;
end $$;

-- ── 1. Table ──────────────────────────────────────────────────────────────────
create table if not exists public.acceptance_reviews (
  id             uuid primary key default gen_random_uuid(),
  entity_type    text not null check (entity_type in ('task', 'ticket')),
  entity_id      uuid not null,
  exit_event_id  bigint not null unique references public.status_events (id),
  submission_no  int not null check (submission_no >= 1),
  outcome        text not null check (outcome in ('accepted', 'accepted_minor', 'major_correction', 'new_request')),
  return_reason  text check (return_reason in ('not_as_instructed', 'client_changed', 'new_scope')),
  note           text,
  recorded_by    uuid references auth.users (id) on delete set null,
  recorded_at    timestamptz not null default now(),
  constraint acceptance_reviews_reason_matches_outcome check ((outcome = 'major_correction') = (return_reason is not null))
);
create index if not exists acceptance_reviews_entity_idx on public.acceptance_reviews (entity_type, entity_id);

alter table public.acceptance_reviews enable row level security;
revoke all on public.acceptance_reviews from anon, authenticated;
grant select, insert on public.acceptance_reviews to authenticated;
grant all on public.acceptance_reviews to service_role;

-- ── 2. Policies (the exists subqueries run under the caller's own RLS, as in 217's status_events_read) ──
drop policy if exists acceptance_reviews_read on public.acceptance_reviews;
create policy acceptance_reviews_read on public.acceptance_reviews for select to authenticated
  using (
    get_my_role() in ('admin', 'super_admin', 'pm', 'developer')
    and (
      (entity_type = 'task' and exists (select 1 from public.tasks t where t.id = entity_id
         and (t.project_id is null or get_my_is_test_user() or not is_test_project(t.project_id))))
      or (entity_type = 'ticket' and exists (select 1 from public.tickets k where k.id = entity_id
         and (k.project_id is null or get_my_is_test_user() or not is_test_project(k.project_id))))
    )
  );

drop policy if exists acceptance_reviews_insert on public.acceptance_reviews;
create policy acceptance_reviews_insert on public.acceptance_reviews for insert to authenticated
  with check (get_my_role() in ('admin', 'super_admin', 'pm') or get_my_is_test_user());

-- ── 3. Guard: the exit event decides entity and ordinal; WHO may record ───────
create or replace function public.acceptance_reviews_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ev        public.status_events%rowtype;
  v_project uuid;
  v_kind    text;
begin
  select * into ev from public.status_events where id = new.exit_event_id;
  if not found or ev.entity_type not in ('task', 'ticket')
     or ev.from_status is distinct from 'for_client_approval' or ev.to_status is not distinct from 'for_client_approval' then
    raise exception 'not_an_exit' using errcode = '22023';
  end if;
  if (new.entity_type is not null and new.entity_type <> ev.entity_type) or (new.entity_id is not null and new.entity_id <> ev.entity_id) then
    raise exception 'entity_mismatch' using errcode = '22023';
  end if;
  new.entity_type := ev.entity_type;
  new.entity_id := ev.entity_id;

  if ev.entity_type = 'task' then
    select project_id, kind into v_project, v_kind from public.tasks where id = ev.entity_id;
    if v_kind = 'checklist' then
      raise exception 'checklist_rows_are_not_reviewed' using errcode = '22023';
    end if;
  else
    select project_id into v_project from public.tickets where id = ev.entity_id;
  end if;

  -- 1 = the first exit. Counts exits (status_events), not reviews, so an unreviewed exit still advances the ordinal.
  select count(*) into new.submission_no
    from public.status_events s
   where s.entity_type = ev.entity_type and s.entity_id = ev.entity_id
     and s.from_status = 'for_client_approval' and s.to_status is distinct from 'for_client_approval'
     and s.id <= ev.id;

  -- A session records as itself and only if it is an admin, made the exit, or owns the project (D5). Service-role writes
  -- (the route's adminClient, scripts) keep the recorded_by they pass.
  if auth.uid() is not null then
    new.recorded_by := auth.uid();
    if get_my_role() not in ('admin', 'super_admin')
       and ev.actor_id is distinct from auth.uid()
       and not exists (select 1 from public.project_members m
                        where m.project_id = v_project and m.user_id = auth.uid() and m.is_owner) then
      raise exception 'not_permitted' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.acceptance_reviews_guard() from public, anon;
grant execute on function public.acceptance_reviews_guard() to authenticated, service_role;

drop trigger if exists acceptance_reviews_guard on public.acceptance_reviews;
create trigger acceptance_reviews_guard
  before insert on public.acceptance_reviews
  for each row execute function public.acceptance_reviews_guard();

-- ── 4. The atomic status change ───────────────────────────────────────────────
create or replace function public.set_status_with_acceptance(
  p_entity_type text, p_entity_id uuid, p_status text,
  p_outcome text default null, p_return_reason text default null, p_note text default null,
  p_require_outcome boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_cur      text;
  v_kind     text := 'task';
  v_event    bigint;
  v_review   uuid;
  v_exit     boolean;
begin
  if p_outcome is not null and p_outcome not in ('accepted', 'accepted_minor', 'major_correction', 'new_request') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if p_return_reason is not null and p_return_reason not in ('not_as_instructed', 'client_changed', 'new_scope') then
    raise exception 'invalid_return_reason' using errcode = '22023';
  end if;
  if p_outcome = 'major_correction' and p_return_reason is null then
    raise exception 'return_reason_required' using errcode = '22023';
  end if;
  if p_outcome is distinct from 'major_correction' and p_return_reason is not null then
    raise exception 'invalid_return_reason' using errcode = '22023';
  end if;
  if p_status is null then
    raise exception 'status_required' using errcode = '22023';
  end if;

  if p_entity_type = 'task' then
    select status, kind into v_cur, v_kind from tasks where id = p_entity_id for update;
  elsif p_entity_type = 'ticket' then
    select status into v_cur from tickets where id = p_entity_id for update;
  else
    raise exception 'invalid_entity_type' using errcode = '22023';
  end if;
  if not found then
    raise exception 'entity_not_found' using errcode = 'P0002';
  end if;

  if p_status is not distinct from v_cur then
    return jsonb_build_object('status', v_cur, 'changed', false);
  end if;

  v_exit := v_cur = 'for_client_approval' and v_kind is distinct from 'checklist';
  if v_exit and p_require_outcome and p_outcome is null then
    raise exception 'acceptance_required' using errcode = 'P0001';
  end if;

  if p_entity_type = 'task' then
    update tasks set status = p_status, updated_at = now() where id = p_entity_id;
  else
    update tickets set status = p_status, updated_at = now() where id = p_entity_id;
  end if;

  if v_exit and p_outcome is not null then
    -- 217's AFTER UPDATE OF status trigger has just written the exit event in this transaction
    select id into v_event from status_events
     where entity_type = p_entity_type and entity_id = p_entity_id and from_status = 'for_client_approval'
     order by id desc limit 1;
    if v_event is null then
      raise exception 'exit_event_missing' using errcode = 'P0002';
    end if;
    insert into acceptance_reviews (entity_type, entity_id, exit_event_id, outcome, return_reason, note, recorded_by)
    values (p_entity_type, p_entity_id, v_event, p_outcome, p_return_reason, nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
    returning id into v_review;
  end if;
  return jsonb_build_object('status', p_status, 'changed', true, 'review_id', v_review);
end $$;
revoke all on function public.set_status_with_acceptance(text, uuid, text, text, text, text, boolean) from public, anon;
grant execute on function public.set_status_with_acceptance(text, uuid, text, text, text, text, boolean) to authenticated, service_role;

commit;
