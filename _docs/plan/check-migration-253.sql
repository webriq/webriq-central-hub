-- Read-only post-apply check for migration 253 (test-data hiding on project_phases, project_deliverables, phase_programme_state). SELECT-only.
-- Expected: every row ok = true, last row "ALL OK".
with
pol as (select tablename t, policyname::text p, permissive, cmd, roles::text r, coalesce(qual,'') q, coalesce(with_check,'') w from pg_policies
        where schemaname='public' and tablename in ('project_phases','project_deliverables','phase_programme_state')),
fn as (select p.oid, p.prosecdef, p.provolatile, p.proconfig, p.proacl, pg_get_functiondef(p.oid) def from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='is_test_phase'),
checks(n, name, ok, detail) as (
  select 1, 'project_phases_test_hidden: RESTRICTIVE, ALL, {authenticated}, USING and WITH CHECK on is_test_project(project_id) / (select get_my_is_test_user())',
         exists (select 1 from pol where t='project_phases' and p='project_phases_test_hidden' and permissive='RESTRICTIVE' and cmd='ALL' and r='{authenticated}'
                 and q like '%is_test_project(project_id)%' and q ilike '%select %get_my_is_test_user()%' and w like '%is_test_project(project_id)%' and w ilike '%select %get_my_is_test_user()%'), null
  union all select 2, 'project_deliverables_test_hidden: the same',
         exists (select 1 from pol where t='project_deliverables' and p='project_deliverables_test_hidden' and permissive='RESTRICTIVE' and cmd='ALL' and r='{authenticated}'
                 and q like '%is_test_project(project_id)%' and q ilike '%select %get_my_is_test_user()%' and w like '%is_test_project(project_id)%' and w ilike '%select %get_my_is_test_user()%'), null
  union all select 3, 'phase_programme_state_test_hidden: RESTRICTIVE, ALL, {authenticated}, USING and WITH CHECK on is_test_phase(phase_id) / (select get_my_is_test_user())',
         exists (select 1 from pol where t='phase_programme_state' and p='phase_programme_state_test_hidden' and permissive='RESTRICTIVE' and cmd='ALL' and r='{authenticated}'
                 and q like '%is_test_phase(phase_id)%' and q ilike '%select %get_my_is_test_user()%' and w like '%is_test_phase(phase_id)%' and w ilike '%select %get_my_is_test_user()%'), null
  union all select 4, 'each new policy is the only RESTRICTIVE policy on its table',
         (select count(*) from pol where permissive='RESTRICTIVE') = 3 and (select count(distinct t) from pol where permissive='RESTRICTIVE') = 3, null
  union all select 5, 'exact policy set per table (nothing extra, nothing lost)',
         (select array_agg(p order by p) from pol where t='project_phases') = array['project_phases_delete','project_phases_insert','project_phases_read','project_phases_test_hidden','project_phases_test_user_all','project_phases_update']
         and (select array_agg(p order by p) from pol where t='project_deliverables') = array['project_deliverables_delete','project_deliverables_insert','project_deliverables_read','project_deliverables_test_hidden','project_deliverables_test_user_all','project_deliverables_update']
         and (select array_agg(p order by p) from pol where t='phase_programme_state') = array['phase_programme_state_delete','phase_programme_state_insert','phase_programme_state_read','phase_programme_state_test_hidden','phase_programme_state_update'],
         (select string_agg(t||'.'||p, ', ' order by t, p) from pol)
  union all select 6, 'is_test_phase(uuid): SECURITY DEFINER, STABLE, search_path = public, coalesce to false',
         (select count(*) = 1 and bool_and(prosecdef and provolatile = 's' and proconfig::text like '%search_path=public%' and def like '%coalesce(%false)%') from fn), null
  union all select 7, 'is_test_phase(uuid): no execute for public / anon; execute for authenticated and service_role',
         (select count(*) = 1 and bool_and(not has_function_privilege('anon', oid, 'EXECUTE') and not exists (select 1 from aclexplode(proacl) x where x.grantee = 0)
                 and has_function_privilege('authenticated', oid, 'EXECUTE') and has_function_privilege('service_role', oid, 'EXECUTE')) from fn), null
  union all select 8, 'RLS is enabled on all three tables',
         (select count(*) = 3 and bool_and(relrowsecurity) from pg_class where oid in ('public.project_phases'::regclass, 'public.project_deliverables'::regclass, 'public.phase_programme_state'::regclass)), null
  union all select 9, 'is_test_phase() behaves: true for a phase of an is_test project, false for a phase of a non-test project (passes with a note when no test phase exists)',
         coalesce((select bool_and(is_test_phase(x.id)) from (select ph.id from project_phases ph join projects pr on pr.id = ph.project_id where pr.is_test limit 5) x), true)
         and coalesce((select not bool_or(is_test_phase(x.id)) from (select ph.id from project_phases ph join projects pr on pr.id = ph.project_id where not pr.is_test limit 5) x), true),
         (select case when exists (select 1 from project_phases ph join projects pr on pr.id = ph.project_id where pr.is_test) then 'checked ' || (select count(*) from project_phases ph join projects pr on pr.id = ph.project_id where pr.is_test) || ' test phase(s)' else 'note: no phase on a test project exists, behaviour not exercised' end)
)
select n, name, ok, detail from checks
union all select 99, 'ALL OK', bool_and(coalesce(ok, false)), null from checks
order by n;
