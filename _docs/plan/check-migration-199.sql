-- Read-only post-apply check for migration 199 (task 553: KB storage policies and KB/log table grants).
-- Run in the Supabase SQL editor after applying. SELECT-only: changes nothing.

-- 1. The 3 tables. Expected: rls_enabled true; every anon_* / auth_* column false; service_role_* unchanged (true).
select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count,
       has_table_privilege('anon', c.oid, 'SELECT') as anon_select,
       has_table_privilege('anon', c.oid, 'INSERT') as anon_insert,
       has_table_privilege('anon', c.oid, 'UPDATE') as anon_update,
       has_table_privilege('anon', c.oid, 'DELETE') as anon_delete,
       has_table_privilege('authenticated', c.oid, 'SELECT') as auth_select,
       has_table_privilege('authenticated', c.oid, 'INSERT') as auth_insert,
       has_table_privilege('authenticated', c.oid, 'UPDATE') as auth_update,
       has_table_privilege('authenticated', c.oid, 'DELETE') as auth_delete,
       has_table_privilege('service_role', c.oid, 'SELECT') as service_select,
       has_table_privilege('service_role', c.oid, 'INSERT') as service_insert,
       has_table_privilege('service_role', c.oid, 'UPDATE') as service_update,
       has_table_privilege('service_role', c.oid, 'DELETE') as service_delete
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('kb_entries', 'kb_corrections', 'task_logs')
order by 1;

-- 2. The 4 dropped policies. Expected: 0 rows.
select policyname, cmd, roles
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname in ('kb_global_upload', 'kb_customer_upload_pm', 'kb_customer_upload_dev', 'kb_read_all');

-- 3. Any storage.objects policy still referencing hub_users. Expected: 0 rows.
select policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and (coalesce(qual, '') || coalesce(with_check, '')) ilike '%hub_users%'
order by 1;

-- 4. The kb bucket itself is untouched (private). Expected: 1 row, public = false.
select id, public from storage.buckets where id = 'kb';
