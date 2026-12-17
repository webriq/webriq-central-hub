-- Read-only post-apply check for migration 249 (task 430 PR D: tasks.milestone_id / tasks.tasklist_id dropped).
-- Run in the Supabase SQL editor after applying. SELECT-only: changes nothing. Expected: every row ok = true, last row "ALL OK".
-- Rows 7-9 compare the md5 of the three function bodies with the ones 249 installs (a newer version made after 249 turns them red on purpose:
-- re-check it by hand and update the hash). Run it only after applying 249 (before it, rows 1-6 are false, which is the point). Take the baseline BEFORE applying and compare it with row 19:
--   select count(*), count(phase_id), count(deliverable_id) from tasks;
-- Row 14 reads cron.job: it needs a role that can read the cron schema (the SQL editor's postgres can). If cron is not installed, drop that row.

with checks(n, name, ok, detail) as (
  select 1, 'old columns tasks.milestone_id and tasks.tasklist_id are gone',
         not exists (select 1 from information_schema.columns where table_schema='public' and table_name='tasks' and column_name in ('milestone_id','tasklist_id')), null
  union all select 2, 'new columns tasks.phase_id and tasks.deliverable_id exist (uuid)',
         (select count(*) from information_schema.columns where table_schema='public' and table_name='tasks' and column_name in ('phase_id','deliverable_id') and data_type='uuid') = 2, null
  union all select 3, 'old FKs gone; new FKs tasks_phase_id_fkey / tasks_deliverable_id_fkey in place (ON DELETE SET NULL)',
         not exists (select 1 from pg_constraint where conrelid='public.tasks'::regclass and conname in ('tasks_milestone_id_fkey','tasks_tasklist_id_fkey'))
         -- exact shape: right column, right target table and column, VALIDATED, ON DELETE SET NULL, ON UPDATE NO ACTION, not deferrable
         and (select count(*) from pg_constraint c where c.conrelid='public.tasks'::regclass and c.contype='f' and c.convalidated and c.confdeltype='n' and c.confupdtype='a' and not c.condeferrable
                 and ((c.conname='tasks_phase_id_fkey' and c.confrelid='public.project_phases'::regclass
                         and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid=c.conrelid and a.attnum = any(c.conkey)) = array['phase_id']
                         and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid=c.confrelid and a.attnum = any(c.confkey)) = array['id'])
                   or (c.conname='tasks_deliverable_id_fkey' and c.confrelid='public.project_deliverables'::regclass
                         and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid=c.conrelid and a.attnum = any(c.conkey)) = array['deliverable_id']
                         and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid=c.confrelid and a.attnum = any(c.confkey)) = array['id']))) = 2,
         (select string_agg(conname||': '||pg_get_constraintdef(oid)||case when convalidated then '' else ' NOT VALID' end, '; ') from pg_constraint where conrelid='public.tasks'::regclass and conname in ('tasks_phase_id_fkey','tasks_deliverable_id_fkey'))
  union all select 4, 'old indexes gone; new indexes tasks_phase_id_idx / tasks_deliverable_id_idx in place',
         (select count(*) from pg_indexes where schemaname='public' and indexname in ('tasks_milestone_id_idx','tasks_tasklist_id_idx')) = 0
         -- exact shape: plain btree on the one right column, valid, not partial, not unique
         and (select count(*) from pg_index i join pg_class ic on ic.oid=i.indexrelid join pg_am am on am.oid=ic.relam
               where i.indrelid='public.tasks'::regclass and i.indisvalid and i.indpred is null and not i.indisunique and i.indnatts=1 and i.indexprs is null and am.amname='btree'
                 and ((ic.relname='tasks_phase_id_idx' and (select attname from pg_attribute where attrelid=i.indrelid and attnum=i.indkey[0]) = 'phase_id')
                   or (ic.relname='tasks_deliverable_id_idx' and (select attname from pg_attribute where attrelid=i.indrelid and attnum=i.indkey[0]) = 'deliverable_id'))) = 2,
         (select string_agg(indexdef, '; ') from pg_indexes where schemaname='public' and indexname in ('tasks_phase_id_idx','tasks_deliverable_id_idx'))
  union all select 5, 'mirror trigger tasks_a_mirror_work_breakdown and function tasks_mirror_work_breakdown are gone',
         not exists (select 1 from pg_trigger where tgrelid='public.tasks'::regclass and tgname='tasks_a_mirror_work_breakdown')
         and to_regprocedure('public.tasks_mirror_work_breakdown()') is null, null
  union all select 6, 'General-default trigger: right function, ENABLED, BEFORE ROW INSERT + UPDATE, fires on deliverable_id and project_id only',
         exists (select 1 from pg_trigger t where t.tgrelid='public.tasks'::regclass and t.tgname='tasks_default_general_tasklist'
                   and t.tgfoid='public.tasks_default_general_tasklist'::regproc and t.tgenabled='O'
                   and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16
                   and pg_get_triggerdef(t.oid) like '%UPDATE OF deliverable_id, project_id ON%'
                   and pg_get_triggerdef(t.oid) not like '%tasklist_id%'
                   and t.tgqual is null and not t.tgisinternal and t.tgnargs = 0
                   and (select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid=t.tgrelid and a.attnum = any(t.tgattr::int2[])) = array['deliverable_id','project_id']),
         (select pg_get_triggerdef(oid) from pg_trigger where tgrelid='public.tasks'::regclass and tgname='tasks_default_general_tasklist')
  union all select 7, 'General-default function: SECURITY DEFINER, search_path=public, fills deliverable_id, no public/anon execute, authenticated + service_role execute',
         (select p.prosecdef and p.proconfig = array['search_path=public'] and p.prosrc like '%new.deliverable_id is null%' and p.prosrc like '%new.deliverable_id := ensure_general_tasklist%'
                 and p.prosrc !~ '\m(milestone_id|tasklist_id)\M'
                 and md5(replace(p.prosrc, chr(13), '')) = 'd1203a6973855ce1fbd6a15d1bdd4e66'   -- exactly the body 249 installs (line endings ignored)
          from pg_proc p where p.oid='public.tasks_default_general_tasklist()'::regprocedure)
         and not exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid='public.tasks_default_general_tasklist()'::regprocedure and x.grantee = 0)
         and not has_function_privilege('anon','public.tasks_default_general_tasklist()'::regprocedure,'EXECUTE')
         and has_function_privilege('authenticated','public.tasks_default_general_tasklist()'::regprocedure,'EXECUTE')
         and has_function_privilege('service_role','public.tasks_default_general_tasklist()'::regprocedure,'EXECUTE'), null
  union all select 8, 'tasks_guard_update: SECURITY INVOKER, search_path=public, tests the new names, none of the old',
         (select not p.prosecdef and p.proconfig = array['search_path=public']
                 and p.prosrc like '%new.deliverable_id is distinct from old.deliverable_id%' and p.prosrc like '%new.phase_id is distinct from old.phase_id%'
                 and p.prosrc like '%''phase_id''%' and p.prosrc like '%''deliverable_id''%'
                 and p.prosrc !~ '\m(milestone_id|tasklist_id)\M'
                 and md5(replace(p.prosrc, chr(13), '')) = '2a199991654b2773fd433d3583f6cec1'   -- exactly the body 249 installs (line endings ignored)
          from pg_proc p where p.oid='public.tasks_guard_update()'::regprocedure)
         -- the trigger itself: enabled, BEFORE UPDATE (not INSERT), FOR EACH ROW, on every column (no UPDATE OF list), no WHEN
         and exists (select 1 from pg_trigger t where t.tgrelid='public.tasks'::regclass and t.tgname='tasks_guard_update' and t.tgfoid='public.tasks_guard_update'::regproc and t.tgenabled='O'
                       and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 0 and (t.tgtype & 8) = 0 and (t.tgtype & 16) = 16 and (t.tgtype & 32) = 0
                       and t.tgattr::text = '' and t.tgqual is null and not t.tgisinternal),
         (select pg_get_triggerdef(oid) from pg_trigger where tgrelid='public.tasks'::regclass and tgname='tasks_guard_update')
  union all select 9, 'move_task: SECURITY DEFINER, search_path=public, SETOF tasks, writes deliverable_id/phase_id, reads project_deliverables with the Phase 1 filter, no tasklists view; service_role only',
         (select p.prosecdef and p.proconfig = array['search_path=public'] and pg_get_function_result(p.oid) = 'SETOF tasks'
                 and p.prosrc like '%set deliverable_id = p_tasklist_id%' and p.prosrc like '%phase_id = v_list_phase%'
                 and p.prosrc like '%from project_deliverables d%' and p.prosrc like '%p.source = ''programme''%' and p.prosrc like '%not (p.phase_number is distinct from 1)%'
                 and p.prosrc !~ '\mtasklists\M' and p.prosrc !~ '\m(milestone_id|tasklist_id)\M'
                 and md5(replace(p.prosrc, chr(13), '')) = '54c05e85ccc88759bb12ae85e4895726'   -- exactly the body 249 installs (line endings ignored)
          from pg_proc p where p.oid='public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure)
         and has_function_privilege('service_role','public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure,'EXECUTE')
         and not has_function_privilege('authenticated','public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure,'EXECUTE')
         and not has_function_privilege('anon','public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure,'EXECUTE')
         and not exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid='public.move_task(uuid,uuid,uuid,uuid,uuid)'::regprocedure and x.grantee = 0), null
  union all select 10, 'no function in any non-system schema names milestone_id / tasklist_id',
         (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not in ('pg_catalog','information_schema') and p.prokind in ('f','p') and p.prosrc ~ '\m(milestone_id|tasklist_id)\M') = 0,
         (select string_agg(n.nspname||'.'||p.proname, ', ') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not in ('pg_catalog','information_schema') and p.prokind in ('f','p') and p.prosrc ~ '\m(milestone_id|tasklist_id)\M')
  union all select 11, 'no trigger definition (any table, incl. WHEN and UPDATE OF lists) names milestone_id / tasklist_id',
         (select count(*) from pg_trigger t where not t.tgisinternal and pg_get_triggerdef(t.oid) ~ '\m(milestone_id|tasklist_id)\M') = 0, null
  union all select 12, 'no column default or generated expression names milestone_id / tasklist_id',
         (select count(*) from pg_attrdef d where pg_get_expr(d.adbin, d.adrelid) ~ '\m(milestone_id|tasklist_id)\M') = 0, null
  union all select 13, 'no realtime publication row filter names milestone_id / tasklist_id, and tasks is still published',
         (select count(*) from pg_publication_rel r where r.prqual is not null and pg_get_expr(r.prqual, r.prrelid) ~ '\m(milestone_id|tasklist_id)\M') = 0
         and exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='tasks'), null
  union all select 14, 'no pg_cron job command names milestone_id / tasklist_id',
         (select count(*) from cron.job where command ~ '\m(milestone_id|tasklist_id)\M') = 0, null
  union all select 15, 'no policy, rule, constraint or index on any table names milestone_id / tasklist_id (the milestones/tasklists views are checked in row 16)',
         (select count(*) from pg_policies where (coalesce(qual,'')||coalesce(with_check,'')) ~ '\m(milestone_id|tasklist_id)\M') = 0
         and (select count(*) from pg_rules where schemaname not in ('pg_catalog','information_schema') and definition ~ '\m(milestone_id|tasklist_id)\M') = 0
         and (select count(*) from pg_constraint where pg_get_constraintdef(oid) ~ '\m(milestone_id|tasklist_id)\M') = 0
         and (select count(*) from pg_indexes where schemaname not in ('pg_catalog','information_schema') and indexdef ~ '\m(milestone_id|tasklist_id)\M') = 0, null
  union all select 16, 'the milestones and tasklists compat views are untouched (they go in task 431): both exist, tasklists still aliases phase_id AS milestone_id',
         to_regclass('public.milestones') is not null and to_regclass('public.tasklists') is not null
         and (select definition like '%phase_id AS milestone_id%' from pg_views where schemaname='public' and viewname='tasklists'), null
  union all select 17, 'no non-checklist task has both phase_id and deliverable_id null (General fills deliverable_id)',
         (select count(*) from public.tasks where phase_id is null and deliverable_id is null and kind is distinct from 'checklist') = 0,
         (select count(*) from public.tasks where phase_id is null and deliverable_id is null and kind is distinct from 'checklist')::text
  union all select 18, 'every deliverable_id points at a real list, every phase_id at a real phase (the FKs hold)',
         (select count(*) from public.tasks t where t.deliverable_id is not null and not exists (select 1 from public.project_deliverables d where d.id = t.deliverable_id)) = 0
         and (select count(*) from public.tasks t where t.phase_id is not null and not exists (select 1 from public.project_phases p where p.id = t.phase_id)) = 0, null
  union all select 19, 'task counts: total / with a phase / with a list (compare with the baseline taken before applying)',
         true, -- information only: compare the detail with the baseline by eye
         (select count(*)||' / '||count(phase_id)||' / '||count(deliverable_id) from public.tasks)
)
select n, name, ok, detail from checks
union all select 99, 'ALL OK', bool_and(coalesce(ok, false)), null from checks
order by n;
