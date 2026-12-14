-- Rollback for migration 248 (task 430 PR B). Safe at any time before 249: the old columns (milestone_id / tasklist_id) stay authoritative and
-- are kept equal to the new ones by the mirror, so dropping the new columns loses nothing. Run it only after the code that uses the new names has
-- been reverted (otherwise those requests fail on the missing columns). The EXECUTE ACL that 248 set on tasks_default_general_tasklist()
-- (task 564 rule: no public / anon, authenticated + service_role) is deliberately left as is: create or replace keeps it, and it is the intended state. Do NOT run it after 249 (that migration drops the old columns).
begin;

drop trigger if exists tasks_a_mirror_work_breakdown on public.tasks;
drop function if exists public.tasks_mirror_work_breakdown();

-- Restore the 183 General fill and its trigger.
create or replace function tasks_default_general_tasklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tasklist_id is null and new.project_id is not null and new.kind is distinct from 'checklist' then
    new.tasklist_id := ensure_general_tasklist(new.project_id);
  end if;
  return new;
end $$;
drop trigger if exists tasks_default_general_tasklist on public.tasks;
create trigger tasks_default_general_tasklist
  before insert or update of tasklist_id, project_id on public.tasks
  for each row execute function tasks_default_general_tasklist();

-- Restore tasks_guard_update verbatim from 243_guards_ignore_generated_ranks.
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
                            'status', 'is_completed', 'completed_on', 'completion_percentage', 'updated_at',
                            'priority_rank', 'status_rank'];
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

-- Dropping the columns also drops their FKs and indexes.
alter table public.tasks drop column if exists phase_id;
alter table public.tasks drop column if exists deliverable_id;

notify pgrst, 'reload schema';

commit;
