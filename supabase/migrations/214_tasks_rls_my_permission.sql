-- Migration 214: tasks write RLS and time_logs read RLS on my_permission() (task 509d, PR 2)
--
-- What it does
--  1. Seeds role_permissions for `tasks.delete`, `tasks.move`, `tasks.assign` and `timelogs.view_all` (20 rows = catalog
--     defaults, the same rows as migration 213, so 213 and 214 apply in either order). SQL my_permission() answers
--     'none' for a missing row, so without the seed the policies below would lock every non-admin out. Idempotent
--     (on conflict do nothing); the history trigger is off for the seed. `tasks.edit` / `tasks.assignee_status` are seeded by 196.
--  2. `tasks` writes: replaces tasks_pm_write (FOR ALL, admin/super_admin/pm, 048), tasks_developer_update (092) and
--     tasks_developer_delete (111) with
--       INSERT  tasks_pm_insert (admin/super_admin/pm, unchanged) — tasks_developer_insert (092) stays as it is
--       UPDATE  tasks_update: reaches the row when tasks.edit / tasks.move / tasks.assign (all, or own = creator) or
--               tasks.assignee_status (own = assignee) covers it; tasks_guard_update (BEFORE UPDATE) then decides per column:
--                 assignees                                  tasks.assign
--                 tasklist_id, parent_task_id, depth         tasks.move
--                 milestone_id (phase)                       tasks.move or tasks.edit
--                 position                                   tasks.move, tasks.edit or tasks.assignee_status (assignees reorder)
--                 status, is_completed, completed_on,
--                 completion_percentage                      tasks.edit, or tasks.assignee_status when the new status is one of
--                                                            the role's listed statuses (role_permissions.params->statuses)
--                 every other column except updated_at       tasks.edit
--               Bypassed for anything that isn't `authenticated`/`anon` (service_role = adminClient, postgres, cron, SECURITY
--               DEFINER functions), for kind = 'checklist' rows (a locked rule: tasks_checklist_* restrictive policies decide)
--               and for Test Users on test projects (migration 181 gives them full access).
--       DELETE  tasks_delete: tasks.delete (all, or own = creator)
--     Left alone: tasks_staff_read, tasks_developer_insert, the restrictive tasks_checklist_write_* policies, the marketing
--     checklist policies, tasks_test_hidden / tasks_test_user_all.
--  3. `time_logs` reads: replaces time_logs_manager_read (048, admin/super_admin/pm/hr) and time_logs_developer_read_all (094,
--     every developer sees every row) with time_logs_staff_read:
--       timelogs.view_all = 'all'                 every row (admin/super_admin always; pm and hr by default)
--       timelogs.view_all = 'own'                 plus rows on a task / ticket that lists the caller as assignee
--                                                 (is_time_log_assignee; a subtask log counts for the subtask's assignees only)
--     time_logs_own (113: own rows, FOR ALL) is untouched, so everybody still reads and writes their own entries.
--  4. task_hours_totals(task_ids uuid[]): the per-task hours total (task_id + sum(hours), nothing else) for tasks the caller can
--     read. It runs as the function owner so it can total rows the caller cannot read one by one; the task visibility check
--     (tasks_staff_read + tasks_checklist_marketing_read + tasks_test_hidden + tasks_test_user_all) is repeated inside the
--     function, and the check script proves it equals what a SELECT on tasks returns for every role and for a Test User.
--  5. tasks_rls_converted(): marker the app probes before Settings may widen the `tasks.*` / `timelogs.*` keys.
--
-- Deliberate change vs today (defaults):
--   * A DEVELOPER no longer reads every employee's time logs. After this migration a developer sees their own entries
--     plus entries on tasks and tickets that list them as assignee (Allen, 2026-12-05: the old read-all was drift, a bug).
--     Hours TOTALS per task are still visible for every task the developer can read (task_hours_totals).
--   * Nothing else moves for the default roles: pm / admin / super_admin unchanged; a developer's task update, delete and
--     reorder rights are identical (creator or assignee reach, status list, assignees on own-created tasks only).
--   * Adding a subtask can append assignees to the parent task; that write now goes through the service role after the
--     route's own canAddSubtask check (the guard, correctly, would refuse an assignee-only developer).
--   * Phase sync of a list's tasks (tasklist move) is likewise written by the service role after the list RLS passed.
--
-- Requires 196 (role_permissions, my_permission), 181 (get_my_is_test_user, is_test_project) and tickets.assignees (132).
-- WRITTEN, NOT APPLIED. Before it is applied the app runs on the old RLS and narrow-only settings.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists tasks_guard_update on public.tasks;
-- drop function if exists public.tasks_guard_update();
-- drop policy if exists tasks_pm_insert on public.tasks;
-- drop policy if exists tasks_update on public.tasks;
-- drop policy if exists tasks_delete on public.tasks;
-- create policy "tasks_pm_write" on public.tasks for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- create policy "tasks_developer_update" on public.tasks for update to authenticated
--   using (get_my_role() = 'developer' and (created_by = auth.uid() or auth.uid() = any(assignees)))
--   with check (get_my_role() = 'developer');
-- create policy "tasks_developer_delete" on public.tasks for delete to authenticated
--   using (get_my_role() = 'developer' and created_by = auth.uid());
-- drop policy if exists time_logs_staff_read on public.time_logs;
-- create policy "time_logs_manager_read" on public.time_logs for select to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm', 'hr'));
-- create policy "time_logs_developer_read_all" on public.time_logs for select to authenticated
--   using (get_my_role() = 'developer');
-- drop function if exists public.task_hours_totals(uuid[]);
-- drop function if exists public.is_time_log_assignee(uuid, uuid);
-- drop function if exists public.task_key_scope_ok(text, uuid, uuid[]);
-- drop function if exists public.my_assignee_statuses();
-- drop function if exists public.tasks_rls_converted();
-- delete from public.role_permissions where action in ('tasks.edit', 'tasks.assignee_status', 'tasks.delete', 'tasks.move', 'tasks.assign', 'timelogs.view_all');
-- insert into public.role_permissions (role, action, scope, params) values
--   ('pm', 'tasks.edit', 'all', null), ('developer', 'tasks.edit', 'own', null), ('marketing', 'tasks.edit', 'none', null), ('hr', 'tasks.edit', 'none', null), ('client', 'tasks.edit', 'none', null),
--   ('pm', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb), ('developer', 'tasks.assignee_status', 'own', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
--   ('marketing', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb), ('hr', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
--   ('client', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb);
-- then re-apply migration 213 (restores its 20 default rows). Clearing the rows also drops any widened cell, which the
-- old RLS would reject. The history trigger logs the deletes and inserts; that is fine.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.role_permissions') is null or to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 214 needs migration 196 (role_permissions, my_permission) applied first';
  end if;
  if to_regprocedure('public.get_my_is_test_user()') is null or to_regprocedure('public.is_test_project(uuid)') is null then
    raise exception 'Migration 214 needs migration 181 (get_my_is_test_user, is_test_project) applied first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tickets' and column_name = 'assignees') then
    raise exception 'Migration 214 needs migration 132 (tickets.assignees) applied first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'time_logs' and column_name = 'issue_id') then
    raise exception 'Migration 214 needs migration 053 (time_logs.issue_id) applied first';
  end if;
end $$;

-- ── 1. Seed ───────────────────────────────────────────────────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'tasks.delete', 'all', null),
  ('developer', 'tasks.delete', 'own', null),
  ('marketing', 'tasks.delete', 'none', null),
  ('hr', 'tasks.delete', 'none', null),
  ('client', 'tasks.delete', 'none', null),
  ('pm', 'tasks.move', 'all', null),
  ('developer', 'tasks.move', 'own', null),
  ('marketing', 'tasks.move', 'none', null),
  ('hr', 'tasks.move', 'none', null),
  ('client', 'tasks.move', 'none', null),
  ('pm', 'tasks.assign', 'all', null),
  ('developer', 'tasks.assign', 'own', null),
  ('marketing', 'tasks.assign', 'none', null),
  ('hr', 'tasks.assign', 'none', null),
  ('client', 'tasks.assign', 'none', null),
  ('pm', 'timelogs.view_all', 'all', null),
  ('developer', 'timelogs.view_all', 'own', null),
  ('marketing', 'timelogs.view_all', 'none', null),
  ('hr', 'timelogs.view_all', 'all', null),
  ('client', 'timelogs.view_all', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action in ('tasks.delete', 'tasks.move', 'tasks.assign', 'timelogs.view_all')) < 20
     or (select count(*) from public.role_permissions where action in ('tasks.edit', 'tasks.assignee_status')) < 10 then
    raise exception 'Migration 214: tasks.* / timelogs.* seed rows missing';
  end if;
end $$;

-- ── 2. Helpers ────────────────────────────────────────────────────────────────
-- Whether the caller's scope for a task key covers one task row. `own` = the creator, except tasks.assignee_status
-- where `own` = an assignee (the same meaning as getTaskEditPermission). Invoker: my_permission() is the definer.
create or replace function public.task_key_scope_ok(p_key text, p_created_by uuid, p_assignees uuid[])
returns boolean
language sql stable
set search_path = public
as $$
  select case (select my_permission(p_key))
    when 'all' then true
    when 'own' then coalesce(
      case when p_key = 'tasks.assignee_status' then auth.uid() = any (p_assignees) else p_created_by = auth.uid() end,
      false)
    else false
  end
$$;
revoke all on function public.task_key_scope_ok(text, uuid, uuid[]) from public, anon;
grant execute on function public.task_key_scope_ok(text, uuid, uuid[]) to authenticated, service_role;

-- The statuses the caller's role may set as an assignee (role_permissions.params->statuses; the catalog default when unset).
create or replace function public.my_assignee_statuses()
returns text[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select array(select jsonb_array_elements_text(rp.params -> 'statuses'))
       from role_permissions rp
      where rp.role = get_my_role() and rp.action = 'tasks.assignee_status' and jsonb_typeof(rp.params -> 'statuses') = 'array'),
    array['in_progress', 'ready_for_qa']
  )
$$;
revoke all on function public.my_assignee_statuses() from public, anon;
grant execute on function public.my_assignee_statuses() to authenticated, service_role;

-- ── 3. tasks write policies ───────────────────────────────────────────────────
drop policy if exists "tasks_pm_write" on public.tasks;
drop policy if exists "tasks_developer_update" on public.tasks;
drop policy if exists "tasks_developer_delete" on public.tasks;
drop policy if exists tasks_pm_insert on public.tasks;
drop policy if exists tasks_update on public.tasks;
drop policy if exists tasks_delete on public.tasks;

create policy tasks_pm_insert on public.tasks for insert to authenticated
  with check (get_my_role() in ('admin', 'super_admin', 'pm'));

-- Any key that can change a part of a task reaches the row (old row, row scope); tasks_guard_update decides per column.
-- The check side only asks for a role-level grant: the guard already judged the old row and the changed columns.
create policy tasks_update on public.tasks for update to authenticated
  using (task_key_scope_ok('tasks.edit', created_by, assignees) or task_key_scope_ok('tasks.move', created_by, assignees)
      or task_key_scope_ok('tasks.assign', created_by, assignees) or task_key_scope_ok('tasks.assignee_status', created_by, assignees))
  with check ((select my_permission('tasks.edit')) <> 'none' or (select my_permission('tasks.move')) <> 'none'
      or (select my_permission('tasks.assign')) <> 'none' or (select my_permission('tasks.assignee_status')) <> 'none');

create policy tasks_delete on public.tasks for delete to authenticated
  using (task_key_scope_ok('tasks.delete', created_by, assignees));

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
  if v_deny is null
     and (new.is_completed is distinct from old.is_completed or new.completed_on is distinct from old.completed_on
          or new.completion_percentage is distinct from old.completion_percentage)
     and not (v_edit or v_astatus) then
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

drop trigger if exists tasks_guard_update on public.tasks;
create trigger tasks_guard_update
  before update on public.tasks
  for each row execute function public.tasks_guard_update();

-- ── 4. time_logs read ─────────────────────────────────────────────────────────
-- Whether the caller is an assignee of the task or ticket a time log belongs to. A subtask's log has the subtask as
-- task_id, so only the subtask's own assignees match. Runs as the owner (it reads tasks / tickets past their RLS) but only
-- answers about the caller (auth.uid()).
create or replace function public.is_time_log_assignee(p_task_id uuid, p_issue_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (p_task_id is not null and exists (select 1 from tasks t where t.id = p_task_id and auth.uid() = any (t.assignees)))
    or (p_issue_id is not null and exists (select 1 from tickets k where k.id = p_issue_id and auth.uid() = any (k.assignees))),
    false)
$$;
revoke all on function public.is_time_log_assignee(uuid, uuid) from public, anon;
grant execute on function public.is_time_log_assignee(uuid, uuid) to authenticated, service_role;

drop policy if exists "time_logs_manager_read" on public.time_logs;
drop policy if exists "time_logs_developer_read_all" on public.time_logs;
drop policy if exists time_logs_staff_read on public.time_logs;

create policy time_logs_staff_read on public.time_logs for select to authenticated
  using ((select my_permission('timelogs.view_all')) = 'all'
      or ((select my_permission('timelogs.view_all')) <> 'none' and is_time_log_assignee(task_id, issue_id)));

-- ── 5. Hours totals for tasks the caller can read ─────────────────────────────
create or replace function public.task_hours_totals(task_ids uuid[])
returns table (task_id uuid, hours numeric)
language sql stable security definer
set search_path = public
as $$
  select t.id, sum(l.hours)::numeric
    from tasks t
    join time_logs l on l.task_id = t.id
   where t.id = any (task_ids)
     -- tasks_staff_read / tasks_checklist_marketing_read / tasks_test_user_all (permissive) ...
     and (get_my_role() in ('admin', 'super_admin', 'pm', 'developer')
          or (get_my_role() = 'marketing' and t.kind = 'checklist')
          or (get_my_is_test_user() and is_test_project(t.project_id)))
     -- ... AND tasks_test_hidden (restrictive)
     and (t.project_id is null or get_my_is_test_user() or not is_test_project(t.project_id))
   group by t.id
$$;
revoke all on function public.task_hours_totals(uuid[]) from public, anon;
grant execute on function public.task_hours_totals(uuid[]) to authenticated, service_role;

-- ── 6. Marker for the app's widening probe ────────────────────────────────────
create or replace function public.tasks_rls_converted()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.tasks_rls_converted() from public, anon;
grant execute on function public.tasks_rls_converted() to authenticated, service_role;

commit;
