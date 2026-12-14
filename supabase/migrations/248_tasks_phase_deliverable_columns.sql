-- Migration 248: tasks.phase_id / tasks.deliverable_id next to milestone_id / tasklist_id (task 430, PR B: the "expand" step)
--
-- What it does
--  Step 1 of the work-breakdown rename (expand / contract, approved by Allen 2026-12-14). It ADDS the new columns and keeps the old
--  ones; nothing is renamed or dropped (249 contracts after the code has moved and a one-week soak).
--   1. tasks.phase_id (FK project_phases, ON DELETE SET NULL) and tasks.deliverable_id (FK project_deliverables, ON DELETE SET NULL),
--      each with an index, same shape as tasks_milestone_id_fkey / tasks_tasklist_id_fkey.
--   2. Backfill: phase_id = milestone_id, deliverable_id = tasklist_id for every task (one UPDATE statement, each row rewritten once).
--   3. Mirror trigger tasks_a_mirror_work_breakdown (BEFORE INSERT OR UPDATE): the side that changed wins and is copied to the other;
--      if both changed to different values the write is refused (errcode 23514). It is named to sort BEFORE tasks_default_general_tasklist
--      and tasks_guard_update, so both see consistent columns. Old code (writes the old names) and new code (writes the new names) can
--      therefore run side by side, and FK ON DELETE SET NULL actions (which null one column) null the mirror too.
--   4. tasks_default_general_tasklist(): the General fill now sets deliverable_id as well, and its trigger also fires on
--      UPDATE OF deliverable_id (clearing the new column re-fills General, as clearing tasklist_id did).
--   5. tasks_guard_update(): verbatim from 243 (243_guards_ignore_generated_ranks; was 235 before the rename) plus the new names: 'phase_id' / 'deliverable_id' in v_special and in the move / phase tests,
--      so a role without tasks.move / tasks.edit is refused whichever name it writes.
--  move_task() is unchanged (it keeps writing the old columns; the mirror fills the new ones). 249 rewrites it.
--
-- Idempotent: add column / create index if not exists, constraints guarded, create or replace, backfill only differing rows.
-- Realtime: the backfill is ONE update statement, so each task row (about 8,200) is rewritten exactly once, and subscribed clients receive
-- one UPDATE event per row of their project (the tasks table is in the supabase_realtime publication). Apply outside working hours.
-- Needs 183 (general default list), 214/216/243 (tasks_guard_update). Written, NOT applied (Allen applies).
-- Rollback: supabase/rollbacks/248_down.sql (drops the new columns and trigger, restores the 183 / 243 function bodies).
-- Post-apply check: _docs/plan/check-migration-248.sql (read-only).

begin;

alter table public.tasks add column if not exists phase_id uuid;
alter table public.tasks add column if not exists deliverable_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'tasks_phase_id_fkey' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_phase_id_fkey foreign key (phase_id) references public.project_phases(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'tasks_deliverable_id_fkey' and conrelid = 'public.tasks'::regclass) then
    alter table public.tasks add constraint tasks_deliverable_id_fkey foreign key (deliverable_id) references public.project_deliverables(id) on delete set null;
  end if;
end $$;

create index if not exists tasks_phase_id_idx on public.tasks (phase_id);
create index if not exists tasks_deliverable_id_idx on public.tasks (deliverable_id);

-- Backfill before the triggers exist (the mirror is created below), only rows that differ.
update public.tasks set phase_id = milestone_id, deliverable_id = tasklist_id
 where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id;

-- Mirror: whichever side changed wins. Not SECURITY DEFINER: it only edits NEW.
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

-- General default list: fill both columns. Trigger order is alphabetical, so the mirror (tasks_a_...) already ran: an insert that
-- sent only deliverable_id arrives here with tasklist_id set too, and an insert that sent neither gets General in both.
create or replace function tasks_default_general_tasklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tasklist_id is null and new.project_id is not null and new.kind is distinct from 'checklist' then
    new.tasklist_id := ensure_general_tasklist(new.project_id);
    new.deliverable_id := new.tasklist_id;
  end if;
  return new;
end $$;

-- Task 564 rule for SECURITY DEFINER helpers: no public / anon execute (create or replace keeps the existing ACL, so state it).
revoke all on function public.tasks_default_general_tasklist() from public, anon;
grant execute on function public.tasks_default_general_tasklist() to authenticated, service_role;

drop trigger if exists tasks_default_general_tasklist on public.tasks;
create trigger tasks_default_general_tasklist
  before insert or update of tasklist_id, deliverable_id, project_id on public.tasks
  for each row execute function tasks_default_general_tasklist();

-- tasks_guard_update: verbatim from 243_guards_ignore_generated_ranks plus the new names (see header).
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

notify pgrst, 'reload schema';

-- Fails the migration (rolls everything back) if the expand didn't land.
do $$
begin
  if exists (select 1 from public.tasks where phase_id is distinct from milestone_id or deliverable_id is distinct from tasklist_id) then
    raise exception 'Migration 248: backfill incomplete';
  end if;
  if (select count(*) from pg_trigger where tgrelid = 'public.tasks'::regclass and tgname = 'tasks_a_mirror_work_breakdown') <> 1 then
    raise exception 'Migration 248: mirror trigger missing';
  end if;
end $$;

commit;
