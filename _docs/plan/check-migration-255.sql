-- Read-only post-apply check for migration 255 (task 630, Desk triage switches). SELECT-only.
-- Expected: every row ok = true, last row "ALL OK".
with
col as (select column_name::text c, data_type::text t, is_nullable::text n, column_default::text d from information_schema.columns where table_schema='public' and table_name='desk_triage_settings'),
pol as (select policyname::text p, cmd, roles::text r, coalesce(qual,'') q from pg_policies where schemaname='public' and tablename='desk_triage_settings'),
checks(n, name, ok, detail) as (
  select 1, 'ai_priority: boolean, not null, default true',
         exists (select 1 from col where c='ai_priority' and t='boolean' and n='NO' and d='true'), (select d from col where c='ai_priority')
  union all select 2, 'mood_alerts: boolean, not null, default true',
         exists (select 1 from col where c='mood_alerts' and t='boolean' and n='NO' and d='true'), (select d from col where c='mood_alerts')
  union all select 3, 'the one settings row exists and nothing was switched off by the migration (both true unless an admin changed them)',
         (select count(*) = 1 from desk_triage_settings), (select 'ai_priority=' || ai_priority || ' mood_alerts=' || mood_alerts from desk_triage_settings limit 1)
  union all select 4, 'RLS is on; exactly the two 235 policies exist (staff read, admin-only update); no other policy and no insert/delete policy',
         (select relrowsecurity from pg_class where oid = 'public.desk_triage_settings'::regclass)
         and (select array_agg(p order by p) from pol) = array['desk_triage_settings_admin_update','desk_triage_settings_staff_read'],
         (select string_agg(p || ':' || cmd, ', ' order by p) from pol)
  union all select 5, 'the update policy is admin / super_admin only (USING)',
         exists (select 1 from pol where p='desk_triage_settings_admin_update' and cmd='UPDATE' and r='{authenticated}' and q like '%get_my_role()%' and q like '%admin%'), null
)
select n, name, ok, detail from checks
union all select 99, 'ALL OK', bool_and(coalesce(ok, false)), null from checks
order by n;
