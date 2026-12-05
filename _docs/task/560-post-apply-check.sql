-- Task 560 post-apply check (read-only). Expect 2 rows, each with the role list, none with "true".
select tablename, policyname, cmd, with_check
from pg_policies
where schemaname = 'public'
  and policyname in ('customer_assets_insert', 'customer_asset_folders_insert')
order by tablename;
