-- Read-only post-apply check for migration 252 (task 509e N6: oi test-data policy). SELECT-only. Expected: every row ok = true, last row "ALL OK".
with
pol as (select policyname::text p, permissive, cmd, roles, coalesce(qual,'') q, coalesce(with_check,'') w from pg_policies
        where schemaname='public' and tablename='onboarding_internal_deliverables'),
checks(n, name, ok, detail) as (
  select 1, 'the restrictive test-data policy exists: FOR ALL, to authenticated, USING and WITH CHECK both on is_test_project / get_my_is_test_user',
         exists (select 1 from pol where p='onboarding_internal_deliverables_test_hidden' and permissive='RESTRICTIVE' and cmd='ALL' and roles='{authenticated}'
                 and q like '%is_test_project(project_id)%' and q like '%get_my_is_test_user()%' and w like '%is_test_project(project_id)%' and w like '%get_my_is_test_user()%'), null
  union all select 2, 'exact policy set on oi: the 251 programme insert/update, the delete, the read and the new restrictive policy, nothing else',
         (select array_agg(p order by p) from pol) = array['onboarding_internal_deliverables_marketing_delete','onboarding_internal_deliverables_pm_developer_read',
           'onboarding_internal_deliverables_programme_insert','onboarding_internal_deliverables_programme_update','onboarding_internal_deliverables_test_hidden'],
         (select string_agg(p, ', ' order by p) from pol)
  union all select 3, 'it is the only restrictive policy on oi', (select count(*) from pol where permissive='RESTRICTIVE') = 1, null
  union all select 4, 'RLS is enabled on oi', (select relrowsecurity from pg_class where oid='public.onboarding_internal_deliverables'::regclass), null
  union all select 5, 'the helpers exist', (select count(*) = 2 from pg_proc where pronamespace='public'::regnamespace and proname in ('is_test_project','get_my_is_test_user')), null
)
select n, name, ok, detail from checks
union all select 99, 'ALL OK', bool_and(coalesce(ok, false)), null from checks
order by n;
