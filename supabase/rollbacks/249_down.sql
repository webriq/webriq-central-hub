-- Rollback for migration 249 (task 430 PR D). Puts the 248 state back: tasks.milestone_id / tasks.tasklist_id come back with their data (copied
-- from phase_id / deliverable_id), their FKs (ON DELETE SET NULL) and indexes, the two-way mirror trigger, the 248 function bodies and the
-- old move_task (reads the tasklists view, writes the old columns; the mirror fills the new ones). The code in the 430 PRs works with both
-- states, so it needs no revert. Nothing is lost: the new columns are authoritative until the backfill below, and the self-check proves the
-- pairs are equal.
-- Same lock rule as 249: ACCESS EXCLUSIVE, lock_timeout 5 s, fails cleanly if another session holds a lock.
-- The backfill is ONE update statement, so each task row is rewritten once (realtime sends one UPDATE event per row of the subscribed
-- project): run it off-hours like 249.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
lock table public.tasks in access exclusive mode;

-- Refuse if 249 is not what is in place: the three functions below are overwritten with the 248 / pre-249 versions, which would silently undo
-- a newer version of them. Expected: exactly the bodies (line endings ignored), SECURITY mode and search_path that 249 installed.
do $$
declare
  v_fn record;
  v_hash text;
  v_def boolean;
  v_cfg text;
begin
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name in ('milestone_id', 'tasklist_id')) <> 0 then
    raise exception 'Rollback 249 refused: tasks.milestone_id / tasks.tasklist_id exist already (249 is not applied, or was already rolled back)';
  end if;
  for v_fn in select * from (values
      ('move_task(uuid,uuid,uuid,uuid,uuid)', '54c05e85ccc88759bb12ae85e4895726', true),
      ('tasks_default_general_tasklist()', 'd1203a6973855ce1fbd6a15d1bdd4e66', true),
      ('tasks_guard_update()', '2a199991654b2773fd433d3583f6cec1', false)) f(name, hash, definer) loop
    select md5(replace(p.prosrc, E'\r', '')), p.prosecdef, p.proconfig::text into v_hash, v_def, v_cfg from pg_proc p where p.oid = to_regprocedure('public.' || v_fn.name);
    if v_hash is null then
      raise exception 'Rollback 249 refused: function public.% is missing', v_fn.name;
    elsif v_hash <> v_fn.hash or v_def is distinct from v_fn.definer or v_cfg is distinct from '{search_path=public}' then
      raise exception 'Rollback 249 refused: function public.% is not the version 249 installed (changed since?). Rolling back would overwrite the newer version: merge it by hand into 249_down.sql first.', v_fn.name;
    end if;
  end loop;
end $$;

alter table public.tasks add column if not exists milestone_id uuid;
alter table public.tasks add column if not exists tasklist_id uuid;

-- Backfill before the triggers exist (the mirror and the old default trigger are created below); only rows that differ.
update public.tasks set milestone_id = phase_id, tasklist_id = deliverable_id
 where milestone_id is distinct from phase_id or tasklist_id is distinct from deliverable_id;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_milestone_id_fkey' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_milestone_id_fkey foreign key (milestone_id) references public.project_phases(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_tasklist_id_fkey' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_tasklist_id_fkey foreign key (tasklist_id) references public.project_deliverables(id) on delete set null;
  end if;
end $$;
create index if not exists tasks_milestone_id_idx on public.tasks (milestone_id);
create index if not exists tasks_tasklist_id_idx on public.tasks (tasklist_id);

-- The mirror (verbatim from 248), named to sort before the default fill and the guard.
create or replace function public.tasks_mirror_work_breakdown()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.phase_id is null then new.phase_id := new.milestone_id;
    elsif new.milestone_id is null then new.milestone_id := new.phase_id;
    elsif new.phase_id is distinct from new.milestone_id then
      raise exception 'tasks.phase_id and tasks.milestone_id disagree (% vs %)', new.phase_id, new.milestone_id using errcode = '23514';
    end if;
    if new.deliverable_id is null then new.deliverable_id := new.tasklist_id;
    elsif new.tasklist_id is null then new.tasklist_id := new.deliverable_id;
    elsif new.deliverable_id is distinct from new.tasklist_id then
      raise exception 'tasks.deliverable_id and tasks.tasklist_id disagree (% vs %)', new.deliverable_id, new.tasklist_id using errcode = '23514';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.phase_id is distinct from old.phase_id and new.milestone_id is not distinct from old.milestone_id then
    new.milestone_id := new.phase_id;
  elsif new.milestone_id is distinct from old.milestone_id and new.phase_id is not distinct from old.phase_id then
    new.phase_id := new.milestone_id;
  elsif new.phase_id is distinct from old.phase_id and new.phase_id is distinct from new.milestone_id then
    raise exception 'tasks.phase_id and tasks.milestone_id changed to different values (% vs %)', new.phase_id, new.milestone_id using errcode = '23514';
  end if;

  if new.deliverable_id is distinct from old.deliverable_id and new.tasklist_id is not distinct from old.tasklist_id then
    new.tasklist_id := new.deliverable_id;
  elsif new.tasklist_id is distinct from old.tasklist_id and new.deliverable_id is not distinct from old.deliverable_id then
    new.deliverable_id := new.tasklist_id;
  elsif new.deliverable_id is distinct from old.deliverable_id and new.deliverable_id is distinct from new.tasklist_id then
    raise exception 'tasks.deliverable_id and tasks.tasklist_id changed to different values (% vs %)', new.deliverable_id, new.tasklist_id using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists tasks_a_mirror_work_breakdown on public.tasks;
create trigger tasks_a_mirror_work_breakdown
  before insert or update on public.tasks
  for each row execute function public.tasks_mirror_work_breakdown();

-- The 248 General default and its trigger (fills both columns; fires on either list name).
create or replace function tasks_default_general_tasklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tasklist_id is null and new.project_id is not null and new.kind is distinct from 'checklist' then
    new.tasklist_id := ensure_general_tasklist(new.project_id);
    new.deliverable_id := new.tasklist_id;
  end if;
  return new;
end $$;
revoke all on function public.tasks_default_general_tasklist() from public, anon;
grant execute on function public.tasks_default_general_tasklist() to authenticated, service_role;
drop trigger if exists tasks_default_general_tasklist on public.tasks;
create trigger tasks_default_general_tasklist
  before insert or update of tasklist_id, deliverable_id, project_id on public.tasks
  for each row execute function tasks_default_general_tasklist();

-- The 248 guard (both name pairs).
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
  v_special text[] := array['assignees', 'tasklist_id', 'deliverable_id', 'parent_task_id', 'depth', 'milestone_id', 'phase_id', 'position',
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
     and (new.tasklist_id is distinct from old.tasklist_id or new.deliverable_id is distinct from old.deliverable_id
          or new.parent_task_id is distinct from old.parent_task_id or new.depth is distinct from old.depth)
     and not v_move then
    v_deny := 'move tasks';
  end if;
  if v_deny is null and (new.milestone_id is distinct from old.milestone_id or new.phase_id is distinct from old.phase_id) and not (v_move or v_edit) then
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

-- move_task as it was in production before 249: reads the tasklists view, writes the old columns.
create or replace function public.move_task(p_task_id uuid, p_tasklist_id uuid, p_parent_task_id uuid, p_before_id uuid, p_after_id uuid)
 RETURNS SETOF tasks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_task tasks;
  v_list_project uuid;
  v_list_milestone uuid;
  v_parent tasks;
  v_subtree uuid[];
  v_height int;
  v_depth int := 0;
  v_before numeric;
  v_after numeric;
  v_pos numeric;
begin
  select * into v_task from tasks where id = p_task_id for update;
  if not found then
    raise exception 'task not found' using errcode = 'no_data_found';
  end if;

  select project_id, milestone_id into v_list_project, v_list_milestone from tasklists where id = p_tasklist_id;
  if v_list_project is distinct from v_task.project_id then
    raise exception 'target list is not in this project' using errcode = 'check_violation';
  end if;

  -- The task + every descendant (lvl cap guards against a corrupt cycle).
  with recursive sub(id, lvl) as (
    select v_task.id, 0
    union all
    select t.id, sub.lvl + 1 from tasks t join sub on t.parent_task_id = sub.id where sub.lvl < 20
  )
  select array_agg(id), max(lvl) into v_subtree, v_height from sub;

  if p_parent_task_id is not null then
    if p_parent_task_id = any(v_subtree) then
      raise exception 'cannot move a task into its own subtask' using errcode = 'check_violation';
    end if;
    select * into v_parent from tasks where id = p_parent_task_id;
    if not found or v_parent.project_id <> v_task.project_id then
      raise exception 'parent task is not in this project' using errcode = 'check_violation';
    end if;
    if v_parent.tasklist_id is distinct from p_tasklist_id then
      raise exception 'parent task is in a different list' using errcode = 'check_violation';
    end if;
    v_depth := coalesce(v_parent.depth, 0) + 1;
  end if;
  if v_depth + v_height > 5 then
    raise exception 'subtask depth limit (5) exceeded' using errcode = 'check_violation';
  end if;

  -- Neighbours only count when they are siblings in the target slot.
  select position into v_before from tasks
   where id = p_before_id and id <> p_task_id
     and parent_task_id is not distinct from p_parent_task_id
     and (p_parent_task_id is not null or tasklist_id = p_tasklist_id);
  select position into v_after from tasks
   where id = p_after_id and id <> p_task_id
     and parent_task_id is not distinct from p_parent_task_id
     and (p_parent_task_id is not null or tasklist_id = p_tasklist_id);

  -- Renumber the slot's siblings 1..n when a neighbour has no position or the gap is too small to split.
  if (p_before_id is not null and v_before is null) or (p_after_id is not null and v_after is null)
     or (v_before is not null and v_after is not null and v_after - v_before < 0.000001) then
    update tasks s set position = r.rn
      from (
        select id, row_number() over (order by position nulls last, created_at, id) as rn
          from tasks
         where id <> p_task_id
           and parent_task_id is not distinct from p_parent_task_id
           and (p_parent_task_id is not null or tasklist_id = p_tasklist_id)
           and project_id = v_task.project_id
      ) r
     where s.id = r.id;
    select position into v_before from tasks where id = p_before_id and id <> p_task_id;
    select position into v_after from tasks where id = p_after_id and id <> p_task_id;
  end if;

  v_pos := case
    when v_before is not null and v_after is not null then (v_before + v_after) / 2
    when v_before is not null then v_before + 1
    when v_after is not null then v_after - 1
    else coalesce((select max(position) from tasks
                    where id <> p_task_id
                      and parent_task_id is not distinct from p_parent_task_id
                      and (p_parent_task_id is not null or tasklist_id = p_tasklist_id)
                      and project_id = v_task.project_id), 0) + 1
  end;

  update tasks
     set tasklist_id = p_tasklist_id,
         milestone_id = v_list_milestone,
         depth = coalesce(depth, 0) + (v_depth - coalesce(v_task.depth, 0)),
         updated_at = now()
   where id = any(v_subtree) and id <> p_task_id;

  update tasks
     set tasklist_id = p_tasklist_id,
         milestone_id = v_list_milestone,
         parent_task_id = p_parent_task_id,
         depth = v_depth,
         position = v_pos,
         updated_at = now()
   where id = p_task_id;

  -- Every row the client must merge: the subtree plus the (possibly renumbered) siblings.
  return query
    select * from tasks
     where id = any(v_subtree)
        or (project_id = v_task.project_id
            and parent_task_id is not distinct from p_parent_task_id
            and (p_parent_task_id is not null or tasklist_id = p_tasklist_id));
end;
$function$;
revoke all on function public.move_task(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.move_task(uuid, uuid, uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';

do $$
begin
  if exists (select 1 from public.tasks where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id) then
    raise exception 'Rollback 249: the old and new columns differ';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.tasks'::regclass and tgname = 'tasks_a_mirror_work_breakdown') <> 1 then
    raise exception 'Rollback 249: mirror trigger missing';
  end if;
end $$;

commit;
