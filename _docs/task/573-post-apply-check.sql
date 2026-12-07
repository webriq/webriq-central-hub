-- Task 573 post-apply check (read-only). RAISES (the run fails) if anything is missing; prints a notice when all is in place.
-- Run after migration 226 AND the manual step supabase/manual/226b_project_assets_storage_test_hidden.sql.
do $$
declare
  n int;
begin
  if to_regprocedure('public.is_test_attachment_parent(text, uuid)') is null or to_regprocedure('public.is_test_project_asset_path(text)') is null then
    raise exception '573: migration 226 not applied (is_test_attachment_parent / is_test_project_asset_path missing)';
  end if;

  select count(*) into n from pg_policies
   where schemaname = 'public' and tablename = 'attachments' and permissive = 'RESTRICTIVE' and roles = '{authenticated}'
     and ((policyname = 'attachments_test_parent_hidden' and cmd = 'SELECT')
       or (policyname = 'attachments_test_parent_insert_guard' and cmd = 'INSERT'));
  if n <> 2 then raise exception '573: expected 2 RESTRICTIVE authenticated policies on attachments from migration 226, found %', n; end if;

  if to_regclass('public.attachments_storage_path_idx') is null then
    raise exception '573: index attachments_storage_path_idx missing';
  end if;

  select count(*) into n from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE' and roles = '{authenticated}'
     and ((policyname = 'project_assets_test_hidden' and cmd = 'SELECT')
       or (policyname = 'project_assets_test_insert_guard' and cmd = 'INSERT'));
  if n <> 2 then
    raise exception '573: storage.objects is missing the RESTRICTIVE policies project_assets_test_hidden (SELECT) / project_assets_test_insert_guard (INSERT) for authenticated (found %). Run supabase/manual/226b_project_assets_storage_test_hidden.sql (the bucket is still readable for test projects'' files)', n;
  end if;

  if has_function_privilege('anon', 'public.is_test_attachment_parent(text, uuid)', 'execute')
     or has_function_privilege('anon', 'public.is_test_project_asset_path(text)', 'execute') then
    raise exception '573: anon can execute a 226 helper';
  end if;
  raise notice '573 post-apply check: OK';
end $$;
