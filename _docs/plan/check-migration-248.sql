-- Read-only post-apply check for migration 248 (task 430 PR B: tasks.phase_id / tasks.deliverable_id, mirror trigger).
-- Run in the Supabase SQL editor after applying. SELECT-only: changes nothing. Expected: every row ok = true, last row "ALL OK".
-- Run it only after applying (before 248 the new columns don't exist, so the query errors). Before applying, take the baseline with:
--   select count(*), count(milestone_id), count(tasklist_id) from tasks;   (rows 14 below must show the same counts)

with checks(n, name, ok, detail) as (
  select 1, 'tasks.phase_id exists (uuid)',
         exists (select 1 from information_schema.columns where table_schema='public' and table_name='tasks' and column_name='phase_id' and data_type='uuid'), null
  union all select 2, 'tasks.deliverable_id exists (uuid)',
         exists (select 1 from information_schema.columns where table_schema='public' and table_name='tasks' and column_name='deliverable_id' and data_type='uuid'), null
  union all select 3, 'FK phase_id -> project_phases, ON DELETE SET NULL',
         exists (select 1 from pg_constraint where conname='tasks_phase_id_fkey' and conrelid='public.tasks'::regclass and confdeltype='n' and confrelid='public.project_phases'::regclass), null
  union all select 4, 'FK deliverable_id -> project_deliverables, ON DELETE SET NULL',
         exists (select 1 from pg_constraint where conname='tasks_deliverable_id_fkey' and conrelid='public.tasks'::regclass and confdeltype='n' and confrelid='public.project_deliverables'::regclass), null
  union all select 5, 'indexes tasks_phase_id_idx and tasks_deliverable_id_idx',
         (select count(*) from pg_indexes where schemaname='public' and indexname in ('tasks_phase_id_idx','tasks_deliverable_id_idx')) = 2, null
  union all select 6, 'old FKs and indexes untouched',
         (select count(*) from pg_constraint where conrelid='public.tasks'::regclass and conname in ('tasks_milestone_id_fkey','tasks_tasklist_id_fkey')) = 2
         and (select count(*) from pg_indexes where schemaname='public' and indexname in ('tasks_milestone_id_idx','tasks_tasklist_id_idx')) = 2, null
  union all select 7, 'mirror trigger: right function, ENABLED, BEFORE, FOR EACH ROW, INSERT + UPDATE',
         exists (select 1 from pg_trigger t where t.tgrelid='public.tasks'::regclass and t.tgname='tasks_a_mirror_work_breakdown'
                   and t.tgfoid='public.tasks_mirror_work_breakdown'::regproc and t.tgenabled='O'
                   and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16), null
  union all select 8, 'mirror sorts first among the BEFORE ROW triggers on tasks (before tasks_default_general_tasklist and tasks_guard_update)',
         (select bool_or(tgname = 'tasks_a_mirror_work_breakdown') and bool_or(tgname = 'tasks_default_general_tasklist') and bool_or(tgname = 'tasks_guard_update')
                 and min(tgname) filter (where tgname in ('tasks_a_mirror_work_breakdown','tasks_default_general_tasklist','tasks_guard_update')) = 'tasks_a_mirror_work_breakdown'
          from pg_trigger where tgrelid='public.tasks'::regclass and not tgisinternal and (tgtype & 1) = 1 and (tgtype & 2) = 2),
         (select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid='public.tasks'::regclass and not tgisinternal and (tgtype & 1) = 1 and (tgtype & 2) = 2)
  union all select 9, 'General-default: trigger fires on deliverable_id, body fills deliverable_id, ACL has no public/anon execute',
         exists (select 1 from pg_trigger where tgrelid='public.tasks'::regclass and tgname='tasks_default_general_tasklist' and pg_get_triggerdef(oid) like '%deliverable_id%')
         and (select p.prosrc like '%new.deliverable_id := new.tasklist_id%' from pg_proc p where p.proname='tasks_default_general_tasklist' and p.pronamespace='public'::regnamespace)
         and not has_function_privilege('anon', 'public.tasks_default_general_tasklist()'::regprocedure, 'EXECUTE')
         and not exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid='public.tasks_default_general_tasklist()'::regprocedure and x.grantee = 0)
         and has_function_privilege('authenticated', 'public.tasks_default_general_tasklist()'::regprocedure, 'EXECUTE')
         and has_function_privilege('service_role', 'public.tasks_default_general_tasklist()'::regprocedure, 'EXECUTE'), null
  union all select 10, 'tasks_guard_update: v_special has both names and the move / phase tests use them',
         (select pg_get_functiondef(p.oid) like '%''phase_id''%' and pg_get_functiondef(p.oid) like '%''deliverable_id''%'
                 and p.prosrc like '%new.deliverable_id is distinct from old.deliverable_id%'
                 and p.prosrc like '%new.phase_id is distinct from old.phase_id%'
          from pg_proc p where p.proname='tasks_guard_update' and p.pronamespace='public'::regnamespace), null
  union all select 10.5, 'mirror function: SECURITY INVOKER and raises 23514 on a conflict',
         (select not p.prosecdef and p.prosrc like '%23514%' from pg_proc p where p.proname='tasks_mirror_work_breakdown' and p.pronamespace='public'::regnamespace), null
  union all select 11, 'move_task still on the old columns (unchanged until 249)',
         (select pg_get_functiondef(p.oid) like '%tasklist_id = p_tasklist_id%' and pg_get_functiondef(p.oid) not like '%deliverable_id%' from pg_proc p where p.proname='move_task' and p.pronamespace='public'::regnamespace), null
  union all select 12, 'no row where phase_id differs from milestone_id',
         (select count(*) from public.tasks where phase_id is distinct from milestone_id) = 0,
         (select count(*) from public.tasks where phase_id is distinct from milestone_id)::text
  union all select 13, 'no row where deliverable_id differs from tasklist_id',
         (select count(*) from public.tasks where deliverable_id is distinct from tasklist_id) = 0,
         (select count(*) from public.tasks where deliverable_id is distinct from tasklist_id)::text
  union all select 14, 'task counts: total / with phase / with deliverable (compare with the same counts for the old columns)',
         (select count(milestone_id) = count(phase_id) and count(tasklist_id) = count(deliverable_id) from public.tasks),
         (select count(*)||' / '||count(phase_id)||' (old '||count(milestone_id)||') / '||count(deliverable_id)||' (old '||count(tasklist_id)||')' from public.tasks)
  union all select 15, 'per-phase task counts identical old vs new',
         (select count(*) from (
            (select milestone_id a, count(*) c from public.tasks group by 1 except select phase_id, count(*) from public.tasks group by 1)
            union all
            (select phase_id, count(*) from public.tasks group by 1 except select milestone_id, count(*) from public.tasks group by 1)) d) = 0, null
  union all select 16, 'per-deliverable task counts identical old vs new',
         (select count(*) from (
            (select tasklist_id a, count(*) c from public.tasks group by 1 except select deliverable_id, count(*) from public.tasks group by 1)
            union all
            (select deliverable_id, count(*) from public.tasks group by 1 except select tasklist_id, count(*) from public.tasks group by 1)) d) = 0, null
)
select n, name, ok, detail from checks
union all select 99, 'ALL OK', bool_and(coalesce(ok, false)), null from checks
order by n;
