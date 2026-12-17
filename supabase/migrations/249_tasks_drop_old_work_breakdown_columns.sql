-- Migration 249: drop tasks.milestone_id / tasks.tasklist_id (task 430, PR D: the "contract" step)
--
-- What it does
--  Last step of the work-breakdown rename (expand / contract, approved by Allen 2026-12-14; 248 added tasks.phase_id / tasks.deliverable_id and
--  a two-way mirror, the code moved onto the new names in C1/C2, one soak week). It removes the old columns.
--   0. Takes an ACCESS EXCLUSIVE lock on tasks first (lock_timeout 5 s: if another session holds a lock it fails cleanly and changes nothing),
--      so no write can slip in between the checks and the drop. Dropping the two old foreign keys also needs a short lock on the tables they
--      point to, project_phases and project_deliverables (taken implicitly by DROP CONSTRAINT). The 5 s limit applies to EACH lock wait, not
--      to the whole migration, so a busy system can make it wait up to 5 s per lock (about 15 s at most) before it fails and changes nothing.
--      Measured on production-sized data: about 60 ms for the work itself on 8,215 rows.
--      A drag or move at that exact moment can fail once with `column "tasklist_id" does not exist`; trying again works.
--   1. Refuses to run (raises, rolls back) if 248's objects are missing, or if ANY task has old and new values that differ. A difference
--      means something still writes the old columns: find that first; this migration never repairs it.
--   1b. Also refuses if move_task, tasks_default_general_tasklist or tasks_guard_update is no longer the version this migration was written
--      against (production on 2026-12-17; compared by md5 of the body, line endings ignored, AND by SECURITY mode and search_path): a newer
--      version must be merged by hand.
--      A re-run after 249 (old columns already gone) does nothing at all: no check, no rewrite, no self-check.
--   2. Rewrites move_task, tasks_default_general_tasklist and tasks_guard_update on the new names and tables only (signatures, SECURITY mode,
--      search_path and grants unchanged). move_task now reads project_deliverables directly, with the `tasklists` view's exact rule: a list
--      in a programme Phase 1 (source = 'programme', phase_number = 1, NULL-safe) is hidden, so a task still can't be moved into one.
--      The General-default trigger is recreated on UPDATE OF deliverable_id, project_id (it depended on tasklist_id).
--   3. Drops the mirror trigger tasks_a_mirror_work_breakdown and its function, then the old FKs, indexes and columns (no CASCADE).
--   4. The `milestones` and `tasklists` views are NOT touched (task 431).
--   5. Self-check at the end: old columns gone; no function body in any non-system schema, no trigger definition, no column default or
--      generated expression, no publication row filter and no pg_cron command still names the old columns; new FKs and indexes intact.
--
-- Idempotent: a second run (old columns already gone) does nothing at all; it never re-creates or overwrites the functions (see 1b).
-- Order: needs 248 (and the 243 guard, 183 General default). It is numbered before 250-256 but applied after them; it touches only tasks, the
-- three functions above and the mirror, none of which 250-256 change (the harness runs both orders).
-- Apply: release the code first (it works with or without the old columns), then apply 249 off-hours. Written, NOT applied (Allen applies).
-- Rollback: supabase/rollbacks/249_down.sql (adds the columns back from phase_id / deliverable_id, restores the mirror and the 248 functions).
-- Post-apply check: _docs/plan/check-migration-249.sql (read-only).

begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
lock table public.tasks in access exclusive mode;

-- ── 1. refuse to run if 248 isn't complete or the two column pairs differ ──
do $$
declare
  v_old int := (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name in ('milestone_id', 'tasklist_id'));
  v_bad bigint;
  v_fn record;
  v_hash text;
  v_def boolean;
  v_cfg text;
begin
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name in ('phase_id', 'deliverable_id')) <> 2 then
    raise exception 'Migration 249 refused: tasks.phase_id / tasks.deliverable_id are missing (apply 248 first)';
  end if;
  if (select count(*) from pg_constraint where conrelid = 'public.tasks'::regclass and conname in ('tasks_phase_id_fkey', 'tasks_deliverable_id_fkey')) <> 2
     or (select count(*) from pg_indexes where schemaname = 'public' and indexname in ('tasks_phase_id_idx', 'tasks_deliverable_id_idx')) <> 2 then
    raise exception 'Migration 249 refused: the new foreign keys or indexes from 248 are missing';
  end if;
  if v_old = 0 then
    -- A re-run after 249: change nothing (the functions below may have been replaced by a newer version since).
    perform set_config('mig249.skip', 'on', true);
    raise notice 'Migration 249: the old columns are already gone; nothing to do';
    return;
  end if;
  if v_old <> 2 then
    raise exception 'Migration 249 refused: only one of tasks.milestone_id / tasks.tasklist_id exists (unexpected state)';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.tasks'::regclass and tgname = 'tasks_a_mirror_work_breakdown') then
    raise exception 'Migration 249 refused: the 248 mirror trigger tasks_a_mirror_work_breakdown is missing';
  end if;
  execute 'select count(*) from public.tasks where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id' into v_bad;
  if v_bad > 0 then
    raise exception 'Migration 249 refused: % task(s) have old and new work-breakdown values that differ. Something still writes milestone_id / tasklist_id: find it first (this migration does not repair).', v_bad;
  end if;
  -- The three functions are replaced below with copies of the versions in production on 2026-12-17 (line endings ignored). If one has been
  -- changed since (a newer guard, a new move_task), replacing it would silently undo that change: refuse and merge by hand instead.
  for v_fn in select * from (values
      ('move_task(uuid,uuid,uuid,uuid,uuid)', 'bb4604cafbc3ee2344b7fca86a47cc03', true),
      ('tasks_default_general_tasklist()', 'e236eb54f96cc1d5fd1152d0310319fa', true),
      ('tasks_guard_update()', 'ba63787a5b9f53e9036f040dfab2b947', false)) f(name, hash, definer) loop
    select md5(replace(p.prosrc, E'\r', '')), p.prosecdef, p.proconfig::text into v_hash, v_def, v_cfg from pg_proc p where p.oid = to_regprocedure('public.' || v_fn.name);
    if v_hash is null then
      raise exception 'Migration 249 refused: function public.% is missing', v_fn.name;
    elsif v_def is distinct from v_fn.definer or v_cfg is distinct from '{search_path=public}' then
      raise exception 'Migration 249 refused: function public.% has a different SECURITY mode or search_path than the version this migration was written against (expected SECURITY %, search_path=public; found SECURITY %, config %). Merge by hand.', v_fn.name, case when v_fn.definer then 'DEFINER' else 'INVOKER' end, case when v_def then 'DEFINER' else 'INVOKER' end, coalesce(v_cfg, 'none');
    elsif v_hash <> v_fn.hash then
      raise exception 'Migration 249 refused: function public.% is not the version this migration was written against (changed since 2026-12-17?). Merge the newer body with the 249 rewrite (new column names only) before applying.', v_fn.name;
    end if;
  end loop;
end $$;

-- ── 2. the three functions, on the new names only (skipped on a re-run) ──
do $mig$
begin
  if current_setting('mig249.skip', true) = 'on' then return; end if;

  -- move_task: same signature, SECURITY DEFINER, search_path and grants as before (service_role only, via the API's adminClient).
  execute $s1$
create or replace function public.move_task(p_task_id uuid, p_tasklist_id uuid, p_parent_task_id uuid, p_before_id uuid, p_after_id uuid)
 RETURNS SETOF tasks
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_task tasks;
  v_list_project uuid;
  v_list_phase uuid;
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

  -- Task 430 (249): reads project_deliverables directly. The old compat view for lists hid the lists of a programme Phase 1 (project_phases.source =
  -- 'programme' and phase_number = 1, NULL-safe); a hidden list is still "not found" here, so a task can't be moved into one.
  select d.project_id, d.phase_id into v_list_project, v_list_phase
    from project_deliverables d
   where d.id = p_tasklist_id
     and not exists (select 1 from project_phases p
                      where p.id = d.phase_id and p.source = 'programme' and not (p.phase_number is distinct from 1));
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
    if v_parent.deliverable_id is distinct from p_tasklist_id then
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
     and (p_parent_task_id is not null or deliverable_id = p_tasklist_id);
  select position into v_after from tasks
   where id = p_after_id and id <> p_task_id
     and parent_task_id is not distinct from p_parent_task_id
     and (p_parent_task_id is not null or deliverable_id = p_tasklist_id);

  -- Renumber the slot's siblings 1..n when a neighbour has no position or the gap is too small to split.
  if (p_before_id is not null and v_before is null) or (p_after_id is not null and v_after is null)
     or (v_before is not null and v_after is not null and v_after - v_before < 0.000001) then
    update tasks s set position = r.rn
      from (
        select id, row_number() over (order by position nulls last, created_at, id) as rn
          from tasks
         where id <> p_task_id
           and parent_task_id is not distinct from p_parent_task_id
           and (p_parent_task_id is not null or deliverable_id = p_tasklist_id)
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
                      and (p_parent_task_id is not null or deliverable_id = p_tasklist_id)
                      and project_id = v_task.project_id), 0) + 1
  end;

  update tasks
     set deliverable_id = p_tasklist_id,
         phase_id = v_list_phase,
         depth = coalesce(depth, 0) + (v_depth - coalesce(v_task.depth, 0)),
         updated_at = now()
   where id = any(v_subtree) and id <> p_task_id;

  update tasks
     set deliverable_id = p_tasklist_id,
         phase_id = v_list_phase,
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
            and (p_parent_task_id is not null or deliverable_id = p_tasklist_id));
end;
$function$
  $s1$;
  execute 'revoke all on function public.move_task(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.move_task(uuid, uuid, uuid, uuid, uuid) to service_role';

  -- General default list. The trigger listed tasklist_id in its UPDATE OF list, which would block the column drop, so it is recreated first.
  execute $s2$
create or replace function public.tasks_default_general_tasklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deliverable_id is null and new.project_id is not null and new.kind is distinct from 'checklist' then
    new.deliverable_id := ensure_general_tasklist(new.project_id);
  end if;
  return new;
end $$;
  $s2$;
  execute 'revoke all on function public.tasks_default_general_tasklist() from public, anon';
  execute 'grant execute on function public.tasks_default_general_tasklist() to authenticated, service_role';
  execute 'drop trigger if exists tasks_default_general_tasklist on public.tasks';
  execute 'create trigger tasks_default_general_tasklist before insert or update of deliverable_id, project_id on public.tasks for each row execute function public.tasks_default_general_tasklist()';

  -- Guard: verbatim from 248 minus the old names.
  execute $s3$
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
  v_special text[] := array['assignees', 'deliverable_id', 'parent_task_id', 'depth', 'phase_id', 'position',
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
     and (new.deliverable_id is distinct from old.deliverable_id
          or new.parent_task_id is distinct from old.parent_task_id or new.depth is distinct from old.depth)
     and not v_move then
    v_deny := 'move tasks';
  end if;
  if v_deny is null and new.phase_id is distinct from old.phase_id and not (v_move or v_edit) then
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
  $s3$;
end $mig$;

-- ── 3. drop the mirror and the old columns ──
drop trigger if exists tasks_a_mirror_work_breakdown on public.tasks;
drop function if exists public.tasks_mirror_work_breakdown();
alter table public.tasks drop constraint if exists tasks_milestone_id_fkey;
alter table public.tasks drop constraint if exists tasks_tasklist_id_fkey;
drop index if exists public.tasks_milestone_id_idx;
drop index if exists public.tasks_tasklist_id_idx;
alter table public.tasks drop column if exists milestone_id;
alter table public.tasks drop column if exists tasklist_id;

notify pgrst, 'reload schema';

-- ── 4. self-check: fails the migration (rolls everything back) if the contract didn't land ──
do $$
declare
  v_n bigint;
begin
  if current_setting('mig249.skip', true) = 'on' then return; end if;   -- a re-run does nothing at all
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name in ('milestone_id', 'tasklist_id')) then
    raise exception 'Migration 249: an old column is still there';
  end if;
  if exists (select 1 from pg_trigger where tgrelid = 'public.tasks'::regclass and tgname = 'tasks_a_mirror_work_breakdown')
     or to_regprocedure('public.tasks_mirror_work_breakdown()') is not null then
    raise exception 'Migration 249: the mirror is still there';
  end if;
  if (select count(*) from pg_constraint where conrelid = 'public.tasks'::regclass and conname in ('tasks_phase_id_fkey', 'tasks_deliverable_id_fkey')) <> 2
     or (select count(*) from pg_indexes where schemaname = 'public' and indexname in ('tasks_phase_id_idx', 'tasks_deliverable_id_idx')) <> 2 then
    raise exception 'Migration 249: the new foreign keys or indexes are missing';
  end if;
  select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname not in ('pg_catalog', 'information_schema') and p.prokind in ('f', 'p') and p.prosrc ~ '\m(milestone_id|tasklist_id)\M';
  if v_n > 0 then raise exception 'Migration 249: % function(s) still name milestone_id / tasklist_id. Find them with: select oid::regprocedure from pg_proc where prosrc ~ ''\m(milestone_id|tasklist_id)\M''. A function that correctly reads the tasklists/milestones VIEW (its milestone_id is the view column) also matches: check each hit, and if it is such a function, adjust this check.', v_n; end if;
  if exists (select 1 from pg_proc where oid = 'public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure and prosrc ~ '\mtasklists\M') then
    raise exception 'Migration 249: move_task still reads the tasklists view';
  end if;
  select count(*) into v_n from pg_trigger t where not t.tgisinternal and pg_get_triggerdef(t.oid) ~ '\m(milestone_id|tasklist_id)\M';
  if v_n > 0 then raise exception 'Migration 249: % trigger(s) still name milestone_id / tasklist_id', v_n; end if;
  select count(*) into v_n from pg_attrdef d where pg_get_expr(d.adbin, d.adrelid) ~ '\m(milestone_id|tasklist_id)\M';
  if v_n > 0 then raise exception 'Migration 249: % column default / generated expression(s) still name milestone_id / tasklist_id', v_n; end if;
  select count(*) into v_n from pg_publication_rel r where r.prqual is not null and pg_get_expr(r.prqual, r.prrelid) ~ '\m(milestone_id|tasklist_id)\M';
  if v_n > 0 then raise exception 'Migration 249: % publication row filter(s) still name milestone_id / tasklist_id', v_n; end if;
  if to_regclass('cron.job') is not null then
    begin
      execute $q$select count(*) from cron.job where command ~ '\m(milestone_id|tasklist_id)\M'$q$ into v_n;
      if v_n > 0 then raise exception 'Migration 249: % pg_cron job(s) still name milestone_id / tasklist_id', v_n; end if;
    exception when insufficient_privilege then
      raise notice 'Migration 249: cron.job is not readable by this role; check the cron commands by hand';
    end;
  end if;
end $$;

commit;
