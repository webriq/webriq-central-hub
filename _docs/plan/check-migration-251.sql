-- Read-only post-apply check for migration 251 (task 509e PR 2b: programme write RLS on my_permission()).
-- Run in the Supabase SQL editor after applying. SELECT-only: changes nothing. Expected: every row ok = true, last row "ALL OK".
-- Run it only after applying 246, 247 (optional) and 251.

with
pol as (select tablename t, policyname::text p, cmd, coalesce(qual,'') q, coalesce(with_check,'') w from pg_policies where schemaname='public'
        and tablename in ('project_phases','project_deliverables','phase_programme_state','onboarding_internal_deliverables')),
fn(name, args) as (values ('project_phases_guard_update','()'), ('project_deliverables_guard_update','()'), ('phase_programme_state_guard_write','()'), ('programme_rls_converted','()')),
checks(n, name, ok, detail) as (
  select 1, 'seed: 25 programme write rows, 6 non-none (add: pm+marketing; 4 other keys: marketing)',
         (select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data')) = 25
         and (select count(*) from role_permissions where action in ('programme.add_deliverables','programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data') and scope <> 'none') = 6
         and exists (select 1 from role_permissions where role='pm' and action='programme.add_deliverables' and scope='all')
         and not exists (select 1 from role_permissions where role='pm' and action in ('programme.update_deliverables','programme.reschedule','programme.complete_phase','programme.edit_wizard_data') and scope <> 'none'), null
  union all select 2, 'no FOR ALL write policy left (only the 181 *_test_user_all policies are FOR ALL)',
         (select count(*) from pol where cmd = 'ALL' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all')) = 0,
         (select string_agg(t||'.'||p, ', ') from pol where cmd = 'ALL' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all'))
  union all select 3, 'project_phases: insert / update / delete policies',
         (select count(*) from pol where t='project_phases' and p in ('project_phases_insert','project_phases_update','project_phases_delete')) = 3
         and not exists (select 1 from pol where p='project_phases_write'), null
  union all select 4, 'project_deliverables: insert / update / delete policies',
         (select count(*) from pol where t='project_deliverables' and p in ('project_deliverables_insert','project_deliverables_update','project_deliverables_delete')) = 3
         and not exists (select 1 from pol where p='project_deliverables_write'), null
  union all select 5, 'phase_programme_state: insert / update / delete policies',
         (select count(*) from pol where t='phase_programme_state' and p in ('phase_programme_state_insert','phase_programme_state_update','phase_programme_state_delete')) = 3
         and not exists (select 1 from pol where p='phase_programme_state_write'), null
  union all select 6, 'onboarding_internal_deliverables: programme insert / update, old marketing insert / update gone, delete + read kept',
         (select count(*) from pol where t='onboarding_internal_deliverables' and p in ('onboarding_internal_deliverables_programme_insert','onboarding_internal_deliverables_programme_update','onboarding_internal_deliverables_marketing_delete','onboarding_internal_deliverables_pm_developer_read')) = 4
         and not exists (select 1 from pol where p in ('onboarding_internal_deliverables_marketing_insert','onboarding_internal_deliverables_marketing_update')), null
  union all select 7, 'UPDATE policies follow the keys',
         exists (select 1 from pol where p='project_phases_update' and q like '%programme.complete_phase%' and w like '%programme.complete_phase%' and q like '%projects.manage_milestones%')
         and exists (select 1 from pol where p='project_deliverables_update' and q like '%programme.update_deliverables%' and q like '%programme.reschedule%' and q like '%projects.manage_tasklists%')
         and exists (select 1 from pol where p='phase_programme_state_update' and q like '%programme.edit_wizard_data%' and w like '%programme.edit_wizard_data%')
         and exists (select 1 from pol where p='phase_programme_state_insert' and w like '%programme.edit_wizard_data%')
         and exists (select 1 from pol where p='onboarding_internal_deliverables_programme_update' and q like '%programme.update_deliverables%')
         and exists (select 1 from pol where p='onboarding_internal_deliverables_programme_insert' and w like '%programme.update_deliverables%'), null
  union all select 8, 'INSERT / DELETE keep the old role list (no programme key in them)',
         (select count(*) from pol where p in ('project_phases_insert','project_phases_delete','project_deliverables_insert','project_deliverables_delete','phase_programme_state_delete')
                   and (q || w) like '%marketing%' and (q || w) not like '%programme.%') = 5, null
  union all select 9, 'programme.add_deliverables is in no policy (app-only key)',
         not exists (select 1 from pol where (q || w) like '%add_deliverables%'), null
  union all select 10, 'guard triggers: right function, ENABLED, BEFORE ROW; phases + deliverables on UPDATE, wizard state and internal deliverables on INSERT + UPDATE',
         (select count(*) from pg_trigger t where not t.tgisinternal and t.tgenabled='O' and (t.tgtype & 1) = 1 and (t.tgtype & 2) = 2 and (
               (t.tgrelid='public.project_phases'::regclass and t.tgname='project_phases_guard_update' and t.tgfoid='public.project_phases_guard_update'::regproc and (t.tgtype & 16) = 16 and (t.tgtype & 4) = 0)
            or (t.tgrelid='public.project_deliverables'::regclass and t.tgname='project_deliverables_guard_update' and t.tgfoid='public.project_deliverables_guard_update'::regproc and (t.tgtype & 16) = 16 and (t.tgtype & 4) = 0)
            or (t.tgrelid='public.phase_programme_state'::regclass and t.tgname='phase_programme_state_guard_write' and t.tgfoid='public.phase_programme_state_guard_write'::regproc and (t.tgtype & 16) = 16 and (t.tgtype & 4) = 4)
            or (t.tgrelid='public.onboarding_internal_deliverables'::regclass and t.tgname='onboarding_internal_deliverables_guard_write' and t.tgfoid='public.onboarding_internal_deliverables_guard_write'::regproc and (t.tgtype & 16) = 16 and (t.tgtype & 4) = 4))) = 4, null
  union all select 11, 'guards fire first among the BEFORE ROW triggers (before set_baseline_due_date / protect_general)',
         (select coalesce(bool_and(first_name like '%guard%'), false) from (
             select (select tgname from pg_trigger x where x.tgrelid = r and not x.tgisinternal and (x.tgtype & 1) = 1 and (x.tgtype & 2) = 2 order by tgname limit 1) first_name
               from unnest(array['public.project_phases'::regclass, 'public.project_deliverables'::regclass, 'public.phase_programme_state'::regclass, 'public.onboarding_internal_deliverables'::regclass]) r) s),
         (select string_agg(tgname, ' < ' order by tgname) from pg_trigger where tgrelid = 'public.project_deliverables'::regclass and not tgisinternal and (tgtype & 1) = 1 and (tgtype & 2) = 2)
  union all select 12, 'guard bodies: every guard has the current_user bypass; the phases and deliverables guards are programme-only and skip a Test User only when BOTH the old and the new project are test projects',
         (select count(*) = 4 and bool_and(pg_get_functiondef(p.oid) like '%current_user not in (''authenticated'', ''anon'')%') from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('project_phases_guard_update','project_deliverables_guard_update','phase_programme_state_guard_write','onboarding_internal_deliverables_guard_write'))
         and (select count(*) = 2 and bool_and(pg_get_functiondef(p.oid) like '%old.source is distinct from ''programme''%' and pg_get_functiondef(p.oid) like '%get_my_is_test_user() and is_test_project(old.project_id) and is_test_project(new.project_id)%')
                from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('project_phases_guard_update','project_deliverables_guard_update')), null
  union all select 18, 'oi guard body: INSERT refuses a created_at other than now() (no back-dating)',
         (select count(*) = 1 and bool_and(pg_get_functiondef(p.oid) like '%tg_op = ''INSERT''%' and pg_get_functiondef(p.oid) like '%new.created_at is distinct from now()%' and pg_get_functiondef(p.oid) like '%array[''created_at'']%')
            from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='onboarding_internal_deliverables_guard_write'), null
  union all select 13, 'apply_programme_dates: NULL-safe, follows programme.reschedule, SECURITY DEFINER',
         (select p.prosecdef and pg_get_functiondef(p.oid) like '%not coalesce(public.programme_effective_role(p_project_id) in (''admin'', ''super_admin'')%' and pg_get_functiondef(p.oid) like '%my_permission(''programme.reschedule'')%'
          from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='apply_programme_dates'), null
  union all select 14, 'ACL: guards, marker and RPC have no public / anon execute; authenticated and service_role can',
         (select bool_and(not has_function_privilege('anon', p.oid, 'EXECUTE') and not exists (select 1 from aclexplode(p.proacl) x where x.grantee = 0)
                          and has_function_privilege('authenticated', p.oid, 'EXECUTE') and has_function_privilege('service_role', p.oid, 'EXECUTE'))
            from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('project_phases_guard_update','project_deliverables_guard_update','phase_programme_state_guard_write','onboarding_internal_deliverables_guard_write','programme_rls_converted','apply_programme_dates')), null
  union all select 15, 'programme_rls_converted() answers true',
         coalesce((select programme_rls_converted()), false), null
  union all select 17, 'exact write-policy sets: the non-SELECT policies of each table (excluding the two 181 policies project_phases_test_user_all / project_deliverables_test_user_all) are exactly the expected names, so an extra permissive policy turns this red',
         (select array_agg(p order by p) from pol where t='project_phases' and cmd <> 'SELECT' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all')) = array['project_phases_delete','project_phases_insert','project_phases_update']
         and (select array_agg(p order by p) from pol where t='project_deliverables' and cmd <> 'SELECT' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all')) = array['project_deliverables_delete','project_deliverables_insert','project_deliverables_update']
         and (select array_agg(p order by p) from pol where t='phase_programme_state' and cmd <> 'SELECT' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all')) = array['phase_programme_state_delete','phase_programme_state_insert','phase_programme_state_update']
         and (select array_agg(p order by p) from pol where t='onboarding_internal_deliverables' and cmd <> 'SELECT' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all')) = array['onboarding_internal_deliverables_marketing_delete','onboarding_internal_deliverables_programme_insert','onboarding_internal_deliverables_programme_update'],
         (select string_agg(t||'.'||p, ', ' order by t, p) from pol where cmd <> 'SELECT' and p not in ('project_phases_test_user_all','project_deliverables_test_user_all'))
  union all select 16, 'my_permission() answers admin = all for the five keys (admin/super_admin keep full access)',
         (select count(*) from role_permissions where action like 'programme.%' and role in ('admin','super_admin')) = 0, 'admin / super_admin are never stored; my_permission() returns all for them'
)
select n, name, ok, detail from checks
union all select 99, 'ALL OK', bool_and(coalesce(ok, false)), null from checks
order by n;
