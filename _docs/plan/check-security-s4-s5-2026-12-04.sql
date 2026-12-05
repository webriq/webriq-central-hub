-- Read-only security check for codebase review items S4 and S5 (2026-12-04, manager).
-- Run in the Supabase SQL editor. SELECT-only: changes nothing.
-- S4: kb_entries, kb_corrections, task_logs were created (migration 027) with no RLS in the migrations.
-- S5: KB storage policies (migration 016) use inline role logic against public.hub_users.

-- 1. RLS on the three tables, plus which API roles can touch them.
select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
       has_table_privilege('anon', c.oid, 'INSERT') as anon_insert,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_select,
       has_table_privilege('authenticated', c.oid, 'INSERT') as auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') as auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') as auth_delete,
       (select reltuples::bigint from pg_class where oid = c.oid) as approx_rows
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('kb_entries', 'kb_corrections', 'task_logs')
order by 1;
-- Exposed = rls_enabled false AND anon_*/auth_* true. If rls_enabled is true with 0 policies, the API sees nothing (safe, maybe broken).

-- 2. Existing policies on those tables (if any).
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public' and tablename in ('kb_entries', 'kb_corrections', 'task_logs')
order by 1, 2;

-- 3. S5: does hub_users still exist, and what do the KB storage policies reference?
select to_regclass('public.hub_users') is not null as hub_users_exists,
       (select reltuples::bigint from pg_class where oid = to_regclass('public.hub_users')) as hub_users_approx_rows;

select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and (coalesce(qual, '') || coalesce(with_check, '')) ilike '%hub_users%'
order by 1;
-- If hub_users is gone/empty while these policies still reference it, KB storage access is broken or wide open depending on the clause.

-- 4. Single-result version (the SQL editor shows only the last statement's output). Added 2026-12-04 after
--    result 3b came back: all 4 kb storage policies still check public.hub_users.
-- Read-only, one result set: S4 table RLS/grants + S5 hub_users vs profiles.
select 'table' as kind, c.relname as name,
       'rls=' || c.relrowsecurity
       || ' policies=' || (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
       || ' anon_sel=' || has_table_privilege('anon', c.oid, 'SELECT')
       || ' anon_ins=' || has_table_privilege('anon', c.oid, 'INSERT')
       || ' auth_sel=' || has_table_privilege('authenticated', c.oid, 'SELECT')
       || ' auth_ins=' || has_table_privilege('authenticated', c.oid, 'INSERT')
       || ' auth_upd=' || has_table_privilege('authenticated', c.oid, 'UPDATE')
       || ' auth_del=' || has_table_privilege('authenticated', c.oid, 'DELETE')
       || ' rows~' || c.reltuples::bigint as detail
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('kb_entries', 'kb_corrections', 'task_logs', 'hub_users')
union all
select 'policy', tablename || '.' || policyname, cmd || ' ' || coalesce(qual, '') || ' / ' || coalesce(with_check, '')
from pg_policies where schemaname = 'public' and tablename in ('kb_entries', 'kb_corrections', 'task_logs', 'hub_users')
union all
select 'hub_users', 'role counts', coalesce(string_agg(role || '=' || n, ', '), 'empty')
from (select role::text, count(*) n from public.hub_users group by role) r
union all
select 'profiles', 'staff missing from hub_users',
       count(*)::text || ' of ' || (select count(*) from public.profiles where role::text <> 'client')::text
from public.profiles p
where p.role::text <> 'client' and not exists (select 1 from public.hub_users h where h.id = p.id)
union all
select 'hub_users', 'client-role rows (can read all KB files)',
       count(*)::text from public.hub_users h where h.role::text = 'client'
union all
select 'storage', 'kb bucket objects', count(*)::text || ' (public bucket=' || coalesce((select public::text from storage.buckets where id = 'kb'), 'n/a') || ')'
from storage.objects where bucket_id = 'kb'
order by 1, 2;
