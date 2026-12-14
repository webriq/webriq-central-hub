-- Migration 243 (was 235; renumbered 2026-12-10 — Allen's 235_email_triage shares the number): the task and ticket update guards ignore the generated sort-rank columns (fixes 242)
--
-- What it does
--  242 added STORED GENERATED columns tasks.priority_rank / status_rank and tickets.status_rank / severity_rank. Postgres computes
--  generated columns after BEFORE triggers, so in tasks_guard_update / tickets_guard_update NEW's rank columns differ from OLD's
--  and every update counted as a plain edit: a developer holding only the assignee tier got "Your role is not permitted to edit
--  tasks" (or "edit tickets") on a status change. This redefines both guards (verbatim from 216) with the rank columns added to
--  v_special. Nobody can write them (generated), so skipping them opens nothing.
--
-- Rollback: re-run the two `create or replace function` blocks from 216.
-- Needs 216 and 232 (sort_ranks). Applied 2026-12-09.

begin;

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
  v_special text[] := array['assignees', 'assignee_id', 'assignee_name', 'assignee_email', 'status', 'updated_at', 'status_rank', 'severity_rank'];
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

commit;
