-- Migration 216: tickets write RLS on my_permission(), ticket_hours_totals(), tasks_guard_update companion-column fix (task 509e, PR 1)
--
-- What it does
--  1. Seeds role_permissions for `tickets.delete`, `tickets.assign` and `timelogs.view_source` (15 rows = catalog defaults).
--     SQL my_permission() answers 'none' for a missing row, so without the seed the policies below would lock every non-admin
--     out. Idempotent (on conflict do nothing); the history trigger is off for the seed. `tickets.edit` / `tickets.assignee_status`
--     are seeded by 196. `timelogs.view_source` is app-only (no policy uses it); it is seeded here so the 508 check finds a row.
--  2. `tickets` writes: replaces tickets_pm_write (FOR ALL, admin/super_admin/pm, 051), tickets_developer_update (132) and
--     tickets_developer_delete (111) with
--       INSERT  tickets_pm_insert (admin/super_admin/pm, unchanged; a developer has no insert policy today and gets none)
--       UPDATE  tickets_update: reaches the row when tickets.edit / tickets.assign (all, or own = creator) or
--               tickets.assignee_status (own = assignee) covers it; tickets_guard_update (BEFORE UPDATE) then decides per column:
--                 assignees, assignee_id, assignee_name,
--                 assignee_email                             tickets.assign
--                 status                                     tickets.edit, or tickets.assignee_status when the new status is one of
--                                                            the role's listed statuses (role_permissions.params->statuses)
--                 every other column except updated_at       tickets.edit
--               Bypassed for anything that isn't `authenticated`/`anon` (service_role = adminClient, postgres, cron, SECURITY
--               DEFINER functions) and for Test Users on test projects (migration 181 gives them full access).
--       DELETE  tickets_delete: tickets.delete (all, or own = creator)
--     Left alone: tickets_staff_read, tickets_test_hidden / tickets_test_user_all.
--     "Assignee" in the row scope means `auth.uid() = any(assignees)`, exactly what tickets_developer_update used (the legacy
--     scalar assignee_id fallback of the app helper never reached the old RLS either).
--  3. ticket_hours_totals(ticket_ids uuid[]): the per-ticket hours total (ticket_id + sum(hours), nothing else) for tickets the
--     caller can read. It runs as the function owner so it can total rows the caller cannot read one by one (509d narrowed
--     developers' time_logs reads); the ticket visibility check (tickets_staff_read + tickets_test_hidden + tickets_test_user_all)
--     is repeated inside the function and the check script proves it equals a SELECT on tickets for every role.
--  4. tickets_rls_converted(): marker the app probes before Settings may widen the `tickets.*` keys.
--  5. tasks_guard_update() is replaced (finding B of 509d): the companion columns is_completed / completed_on /
--     completion_percentage were writable by any tasks.assignee_status holder without the status-list check. Now they need
--     tasks.edit, or tasks.assignee_status with the row's NEW status in the role's listed statuses. Nothing else in the function
--     changes; the 214 text is the rollback. (The app never writes these columns outside the Zoho import, which uses the
--     service role.)
--
-- Defaults change only for:
--   * a developer who is only an ASSIGNEE of a ticket (not its creator) can no longer, by raw DB or an MCP token, change fields
--     beyond status (in_progress/ready_for_qa): title, description, severity, due date, notes, flag, assignees, other statuses.
--     The app API already refused all of these (ASSIGNEE_ALLOWED_FIELDS = status). Creators, pm, admin, super_admin unchanged.
--   * a developer who is only an ASSIGNEE of a task can no longer, by raw DB or an MCP token, set is_completed / completed_on /
--     completion_percentage on their own (finding B). The app never writes those columns.
--   Admin, super_admin, pm, marketing, hr and client are unchanged. Test Users unchanged on test projects.
--
-- Requires 196 (role_permissions, my_permission), 181 (get_my_is_test_user, is_test_project) and 214 (tasks_guard_update,
-- my_assignee_statuses). WRITTEN, NOT APPLIED. Before it is applied the app runs on the old RLS and narrow-only settings.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists tickets_guard_update on public.tickets;
-- drop function if exists public.tickets_guard_update();
-- drop policy if exists tickets_pm_insert on public.tickets;
-- drop policy if exists tickets_update on public.tickets;
-- drop policy if exists tickets_delete on public.tickets;
-- create policy "tickets_pm_write" on public.tickets for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- create policy "tickets_developer_update" on public.tickets for update to authenticated
--   using (get_my_role() = 'developer' and (created_by = auth.uid() or auth.uid() = any(assignees)))
--   with check (get_my_role() = 'developer');
-- create policy "tickets_developer_delete" on public.tickets for delete to authenticated
--   using (get_my_role() = 'developer' and created_by = auth.uid());
-- drop function if exists public.ticket_hours_totals(uuid[]);
-- drop function if exists public.ticket_key_scope_ok(text, uuid, uuid[]);
-- drop function if exists public.my_ticket_assignee_statuses();
-- drop function if exists public.tickets_rls_converted();
-- delete from public.role_permissions where action in ('tickets.edit', 'tickets.assignee_status', 'tickets.delete', 'tickets.assign', 'timelogs.view_source');
-- insert into public.role_permissions (role, action, scope, params) values
--   ('pm', 'tickets.edit', 'all', null), ('developer', 'tickets.edit', 'own', null), ('marketing', 'tickets.edit', 'none', null), ('hr', 'tickets.edit', 'none', null), ('client', 'tickets.edit', 'none', null),
--   ('pm', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb), ('developer', 'tickets.assignee_status', 'own', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
--   ('marketing', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb), ('hr', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
--   ('client', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb);
-- create or replace function public.tasks_guard_update()
-- returns trigger
-- language plpgsql
-- set search_path = public
-- as $fn$
-- declare
--   v_old jsonb := to_jsonb(old);
--   v_new jsonb := to_jsonb(new);
--   v_edit boolean;
--   v_move boolean;
--   v_assign boolean;
--   v_astatus boolean;
--   v_deny text;
--   v_special text[] := array['assignees', 'tasklist_id', 'parent_task_id', 'depth', 'milestone_id', 'position',
--                             'status', 'is_completed', 'completed_on', 'completion_percentage', 'updated_at'];
-- begin
--   if current_user not in ('authenticated', 'anon') then
--     return new;
--   end if;
--   if old.kind = 'checklist' then
--     return new;
--   end if;
--   if get_my_is_test_user() and is_test_project(old.project_id) then
--     return new;
--   end if;
--   v_edit := task_key_scope_ok('tasks.edit', old.created_by, old.assignees);
--   v_move := task_key_scope_ok('tasks.move', old.created_by, old.assignees);
--   v_assign := task_key_scope_ok('tasks.assign', old.created_by, old.assignees);
--   v_astatus := task_key_scope_ok('tasks.assignee_status', old.created_by, old.assignees);
--   if new.assignees is distinct from old.assignees and not v_assign then
--     v_deny := 'change who a task is assigned to';
--   end if;
--   if v_deny is null
--      and (new.tasklist_id is distinct from old.tasklist_id or new.parent_task_id is distinct from old.parent_task_id or new.depth is distinct from old.depth)
--      and not v_move then
--     v_deny := 'move tasks';
--   end if;
--   if v_deny is null and new.milestone_id is distinct from old.milestone_id and not (v_move or v_edit) then
--     v_deny := 'move tasks to another phase';
--   end if;
--   if v_deny is null and new.position is distinct from old.position and not (v_move or v_edit or v_astatus) then
--     v_deny := 'reorder tasks';
--   end if;
--   if v_deny is null and new.status is distinct from old.status and not v_edit then
--     if not v_astatus or new.status <> all (my_assignee_statuses()) then
--       v_deny := 'set this task status';
--     end if;
--   end if;
--   if v_deny is null
--      and (new.is_completed is distinct from old.is_completed or new.completed_on is distinct from old.completed_on
--           or new.completion_percentage is distinct from old.completion_percentage)
--      and not (v_edit or v_astatus) then
--     v_deny := 'set this task status';
--   end if;
--   if v_deny is null and (v_new - v_special) is distinct from (v_old - v_special) and not v_edit then
--     v_deny := 'edit tasks';
--   end if;
--   if v_deny is not null then
--     raise exception 'Your role is not permitted to %', v_deny using errcode = '42501';
--   end if;
--   return new;
-- end $fn$;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.role_permissions') is null or to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 216 needs migration 196 (role_permissions, my_permission) applied first';
  end if;
  if to_regprocedure('public.get_my_is_test_user()') is null or to_regprocedure('public.is_test_project(uuid)') is null then
    raise exception 'Migration 216 needs migration 181 (get_my_is_test_user, is_test_project) applied first';
  end if;
  if to_regprocedure('public.tasks_rls_converted()') is null or to_regprocedure('public.my_assignee_statuses()') is null
     or to_regprocedure('public.task_key_scope_ok(text,uuid,uuid[])') is null then
    raise exception 'Migration 216 needs migration 214 (tasks_guard_update, my_assignee_statuses) applied first';
  end if;
end $$;

-- ── 1. Seed ───────────────────────────────────────────────────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'tickets.delete', 'all', null),
  ('developer', 'tickets.delete', 'own', null),
  ('marketing', 'tickets.delete', 'none', null),
  ('hr', 'tickets.delete', 'none', null),
  ('client', 'tickets.delete', 'none', null),
  ('pm', 'tickets.assign', 'all', null),
  ('developer', 'tickets.assign', 'own', null),
  ('marketing', 'tickets.assign', 'none', null),
  ('hr', 'tickets.assign', 'none', null),
  ('client', 'tickets.assign', 'none', null),
  ('pm', 'timelogs.view_source', 'all', null),
  ('developer', 'timelogs.view_source', 'none', null),
  ('marketing', 'timelogs.view_source', 'none', null),
  ('hr', 'timelogs.view_source', 'all', null),
  ('client', 'timelogs.view_source', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action in ('tickets.delete', 'tickets.assign', 'timelogs.view_source')) < 15
     or (select count(*) from public.role_permissions where action in ('tickets.edit', 'tickets.assignee_status')) < 10 then
    raise exception 'Migration 216: tickets.* / timelogs.view_source seed rows missing';
  end if;
end $$;

-- ── 2. Helpers ────────────────────────────────────────────────────────────────
-- Whether the caller's scope for a ticket key covers one ticket row. `own` = the creator, except tickets.assignee_status
-- where `own` = an assignee (the same meaning as getTicketEditPermission). Invoker: my_permission() is the definer.
create or replace function public.ticket_key_scope_ok(p_key text, p_created_by uuid, p_assignees uuid[])
returns boolean
language sql stable
set search_path = public
as $$
  select case (select my_permission(p_key))
    when 'all' then true
    when 'own' then coalesce(
      case when p_key = 'tickets.assignee_status' then auth.uid() = any (p_assignees) else p_created_by = auth.uid() end,
      false)
    else false
  end
$$;
revoke all on function public.ticket_key_scope_ok(text, uuid, uuid[]) from public, anon;
grant execute on function public.ticket_key_scope_ok(text, uuid, uuid[]) to authenticated, service_role;

-- The statuses the caller's role may set as a ticket assignee (role_permissions.params->statuses; the catalog default when unset).
create or replace function public.my_ticket_assignee_statuses()
returns text[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select array(select jsonb_array_elements_text(rp.params -> 'statuses'))
       from role_permissions rp
      where rp.role = get_my_role() and rp.action = 'tickets.assignee_status' and jsonb_typeof(rp.params -> 'statuses') = 'array'),
    array['in_progress', 'ready_for_qa']
  )
$$;
revoke all on function public.my_ticket_assignee_statuses() from public, anon;
grant execute on function public.my_ticket_assignee_statuses() to authenticated, service_role;

-- ── 3. tickets write policies ─────────────────────────────────────────────────
drop policy if exists "tickets_pm_write" on public.tickets;
drop policy if exists "tickets_developer_update" on public.tickets;
drop policy if exists "tickets_developer_delete" on public.tickets;
drop policy if exists tickets_pm_insert on public.tickets;
drop policy if exists tickets_update on public.tickets;
drop policy if exists tickets_delete on public.tickets;

create policy tickets_pm_insert on public.tickets for insert to authenticated
  with check (get_my_role() in ('admin', 'super_admin', 'pm'));

-- Any key that can change a part of a ticket reaches the row (old row, row scope); tickets_guard_update decides per column.
-- The check side only asks for a role-level grant: the guard already judged the old row and the changed columns.
create policy tickets_update on public.tickets for update to authenticated
  using (ticket_key_scope_ok('tickets.edit', created_by, assignees) or ticket_key_scope_ok('tickets.assign', created_by, assignees)
      or ticket_key_scope_ok('tickets.assignee_status', created_by, assignees))
  with check ((select my_permission('tickets.edit')) <> 'none' or (select my_permission('tickets.assign')) <> 'none'
      or (select my_permission('tickets.assignee_status')) <> 'none');

create policy tickets_delete on public.tickets for delete to authenticated
  using (ticket_key_scope_ok('tickets.delete', created_by, assignees));

create or replace function public.tickets_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_edit boolean;
  v_assign boolean;
  v_astatus boolean;
  v_deny text;
  -- columns with their own key (everything else, bar updated_at, is a plain edit)
  v_special text[] := array['assignees', 'assignee_id', 'assignee_name', 'assignee_email', 'status', 'updated_at'];
begin
  -- Not an end-user session: service_role (adminClient), postgres, cron, SECURITY DEFINER functions.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  -- Test Users have full access to tickets on test projects (migration 181).
  if get_my_is_test_user() and is_test_project(old.project_id) then
    return new;
  end if;

  v_edit := ticket_key_scope_ok('tickets.edit', old.created_by, old.assignees);
  v_assign := ticket_key_scope_ok('tickets.assign', old.created_by, old.assignees);
  v_astatus := ticket_key_scope_ok('tickets.assignee_status', old.created_by, old.assignees);

  if (new.assignees is distinct from old.assignees or new.assignee_id is distinct from old.assignee_id
      or new.assignee_name is distinct from old.assignee_name or new.assignee_email is distinct from old.assignee_email)
     and not v_assign then
    v_deny := 'change who a ticket is assigned to';
  end if;
  if v_deny is null and new.status is distinct from old.status and not v_edit then
    if not v_astatus or new.status <> all (my_ticket_assignee_statuses()) then
      v_deny := 'set this ticket status';
    end if;
  end if;
  -- Every other changed column is a plain edit.
  if v_deny is null and (v_new - v_special) is distinct from (v_old - v_special) and not v_edit then
    v_deny := 'edit tickets';
  end if;

  if v_deny is not null then
    raise exception 'Your role is not permitted to %', v_deny using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.tickets_guard_update() from public, anon;
grant execute on function public.tickets_guard_update() to authenticated, service_role;

drop trigger if exists tickets_guard_update on public.tickets;
create trigger tickets_guard_update
  before update on public.tickets
  for each row execute function public.tickets_guard_update();

-- ── 4. Hours totals for tickets the caller can read ───────────────────────────
create or replace function public.ticket_hours_totals(ticket_ids uuid[])
returns table (ticket_id uuid, hours numeric)
language sql stable security definer
set search_path = public
as $$
  select k.id, sum(l.hours)::numeric
    from tickets k
    join time_logs l on l.issue_id = k.id
   where k.id = any (ticket_ids)
     -- tickets_staff_read / tickets_test_user_all (permissive) ...
     and (get_my_role() in ('admin', 'super_admin', 'pm', 'developer')
          or (get_my_is_test_user() and is_test_project(k.project_id)))
     -- ... AND tickets_test_hidden (restrictive)
     and (get_my_is_test_user() or not is_test_project(k.project_id))
   group by k.id
$$;
revoke all on function public.ticket_hours_totals(uuid[]) from public, anon;
grant execute on function public.ticket_hours_totals(uuid[]) to authenticated, service_role;

-- ── 5. Marker for the app's widening probe ────────────────────────────────────
create or replace function public.tickets_rls_converted()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.tickets_rls_converted() from public, anon;
grant execute on function public.tickets_rls_converted() to authenticated, service_role;

-- ── 6. tasks_guard_update: companion columns follow the status list (509d finding B) ─
create or replace function public.tasks_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_edit boolean;
  v_move boolean;
  v_assign boolean;
  v_astatus boolean;
  v_deny text;
  -- columns with their own key (everything else, bar updated_at, is a plain edit)
  v_special text[] := array['assignees', 'tasklist_id', 'parent_task_id', 'depth', 'milestone_id', 'position',
                            'status', 'is_completed', 'completed_on', 'completion_percentage', 'updated_at'];
begin
  -- Not an end-user session: service_role (adminClient), postgres, cron, SECURITY DEFINER functions.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  -- Checklist rows are a locked rule (tasks_checklist_* restrictive policies decide, not a key).
  if old.kind = 'checklist' then
    return new;
  end if;
  -- Test Users have full access to tasks on test projects (migration 181).
  if get_my_is_test_user() and is_test_project(old.project_id) then
    return new;
  end if;

  v_edit := task_key_scope_ok('tasks.edit', old.created_by, old.assignees);
  v_move := task_key_scope_ok('tasks.move', old.created_by, old.assignees);
  v_assign := task_key_scope_ok('tasks.assign', old.created_by, old.assignees);
  v_astatus := task_key_scope_ok('tasks.assignee_status', old.created_by, old.assignees);

  if new.assignees is distinct from old.assignees and not v_assign then
    v_deny := 'change who a task is assigned to';
  end if;
  if v_deny is null
     and (new.tasklist_id is distinct from old.tasklist_id or new.parent_task_id is distinct from old.parent_task_id or new.depth is distinct from old.depth)
     and not v_move then
    v_deny := 'move tasks';
  end if;
  if v_deny is null and new.milestone_id is distinct from old.milestone_id and not (v_move or v_edit) then
    v_deny := 'move tasks to another phase';
  end if;
  if v_deny is null and new.position is distinct from old.position and not (v_move or v_edit or v_astatus) then
    v_deny := 'reorder tasks';
  end if;
  if v_deny is null and new.status is distinct from old.status and not v_edit then
    if not v_astatus or new.status <> all (my_assignee_statuses()) then
      v_deny := 'set this task status';
    end if;
  end if;
  -- 216: the companion columns are part of a status write. An assignee-only holder may touch them only while the row's new
  -- status is one of the role's listed statuses (tasks.edit may always).
  if v_deny is null
     and (new.is_completed is distinct from old.is_completed or new.completed_on is distinct from old.completed_on
          or new.completion_percentage is distinct from old.completion_percentage)
     and not (v_edit or (v_astatus and new.status = any (my_assignee_statuses()))) then
    v_deny := 'set this task status';
  end if;
  -- Every other changed column is a plain edit.
  if v_deny is null and (v_new - v_special) is distinct from (v_old - v_special) and not v_edit then
    v_deny := 'edit tasks';
  end if;

  if v_deny is not null then
    raise exception 'Your role is not permitted to %', v_deny using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.tasks_guard_update() from public, anon;
grant execute on function public.tasks_guard_update() to authenticated, service_role;

commit;
