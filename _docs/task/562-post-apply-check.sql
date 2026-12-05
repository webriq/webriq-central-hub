-- Task 562 post-apply check (read-only). RAISES (the run fails) if anything is missing; prints a notice when all is in place.
-- Run after migration 205 AND the manual step supabase/manual/205b_customer_assets_storage_test_hidden.sql.
do $$
declare
  n int;
begin
  select count(*) into n from pg_policies
   where schemaname = 'public' and tablename in ('customer_assets', 'customer_asset_folders')
     and policyname in ('customer_assets_test_hidden', 'customer_assets_test_insert_guard', 'customer_assets_test_user_all',
                        'customer_asset_folders_test_hidden', 'customer_asset_folders_test_insert_guard', 'customer_asset_folders_test_user_all');
  if n <> 6 then raise exception '562: expected 6 table policies from migration 205, found %', n; end if;

  select count(*) into n from pg_policies
   where schemaname = 'public' and tablename in ('customer_assets', 'customer_asset_folders')
     and policyname like '%_test_hidden' and permissive = 'RESTRICTIVE' and cmd = 'SELECT';
  if n <> 2 then raise exception '562: the two _test_hidden policies must be RESTRICTIVE SELECT, found %', n; end if;

  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'customer_assets_test_hidden' and permissive = 'RESTRICTIVE' and cmd = 'SELECT' and roles = '{authenticated}') then
    raise exception '562: storage.objects has no RESTRICTIVE SELECT policy customer_assets_test_hidden for authenticated. Run supabase/manual/205b_customer_assets_storage_test_hidden.sql (the bucket is still readable for test customers'' files)';
  end if;

  if has_function_privilege('anon', 'public.is_test_customer(text)', 'execute') then
    raise exception '562: anon can execute is_test_customer(text)';
  end if;
  raise notice '562 post-apply check: OK';
end $$;
