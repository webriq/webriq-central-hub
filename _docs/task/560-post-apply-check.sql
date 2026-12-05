-- Task 560 post-apply check (read-only). Expect 2 rows, none with "true": the role lists from migration 204, or
-- `my_permission('customers.manage_assets')` when migration 203 is applied (204 then leaves 203's policies alone).
select tablename, policyname, cmd, with_check
from pg_policies
where schemaname = 'public'
  and policyname in ('customer_assets_insert', 'customer_asset_folders_insert')
order by tablename;
