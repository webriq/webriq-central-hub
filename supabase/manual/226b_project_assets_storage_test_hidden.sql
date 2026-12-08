-- 226b (task 573) — MANUAL, REQUIRED companion of migration 226: hide test projects' files in the `project-assets`
-- storage bucket from non-test users. Fail-loud: it raises (and changes nothing) unless it really created both policies.
--
-- Why manual: on hosted Supabase `storage.objects` is owned by `supabase_storage_admin` and the migration role is not a member
-- of it. The Supabase SQL editor can still manage policies on that table, so there is deliberately NO pg_has_role pre-check
-- (it refuses falsely; see 225b). If the session really can't create the policy, the CREATE fails with
-- "must be owner of table objects" and nothing is applied (one transaction).
-- Without this step a non-test admin / super_admin / pm / developer can still read a test project's files straight from the
-- bucket (migration 115's `project_assets_staff_read`), although every table-level route is closed.
--
-- WHAT IT DOES: two RESTRICTIVE policies on storage.objects, `to authenticated`, scoped to bucket `project-assets`
-- (every other bucket is untouched, including 225b's):
--   project_assets_test_hidden        SELECT  bucket_id <> 'project-assets'
--                                             or not public.is_test_project_asset_path(name) or public.get_my_is_test_user()
--   project_assets_test_insert_guard  INSERT  the same check (no upload into a test project's folder by a non-test user)
-- is_test_project_asset_path() (migration 226) matches `tasks/<id>/`, `issues/<id>/`, `comments/<id>/` and any path registered
-- in `attachments` (zoho/<zohoId>/…). Known limits: stackshift-orders/incoming/ objects and the public task-content bucket are
-- not covered. A restrictive SELECT also limits what update / delete through the Storage API can reach.
-- service_role bypasses RLS: server-side signing and uploads (adminClient) are unaffected.
--
-- STEPS
--  1. Apply migration 226 first (it creates public.is_test_project_asset_path(text)).
--  2. Run THIS FILE in the Supabase SQL editor. If it fails with "must be owner of table objects", nothing was applied;
--     use the fallback:
--  3. FALLBACK: Dashboard → Storage → Policies → `objects` → New policy → "For full customization" (SQL), and paste the two
--     `create policy` statements from below (AS RESTRICTIVE, FOR SELECT / FOR INSERT, TO authenticated).
--  4. Verify: run `_docs/task/573-post-apply-check.sql`. It RAISES if a policy is missing or isn't restrictive/authenticated-only.
--
-- Idempotent. Needs migration 226 (and 181 for get_my_is_test_user).
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop policy if exists project_assets_test_hidden on storage.objects;
-- drop policy if exists project_assets_test_insert_guard on storage.objects;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('storage.objects') is null then
    raise exception '226b: storage.objects not found';
  end if;
  if to_regprocedure('public.is_test_project_asset_path(text)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception '226b: apply migration 226 (public.is_test_project_asset_path) and 181 first';
  end if;
end $$;

drop policy if exists project_assets_test_hidden on storage.objects;
create policy project_assets_test_hidden on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'project-assets' or not public.is_test_project_asset_path(name) or public.get_my_is_test_user());

drop policy if exists project_assets_test_insert_guard on storage.objects;
create policy project_assets_test_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'project-assets' or not public.is_test_project_asset_path(name) or public.get_my_is_test_user());

-- Fail-loud: both policies must exist, restrictive, for authenticated only.
do $$
begin
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE'
        and roles = '{authenticated}'
        and ((policyname = 'project_assets_test_hidden' and cmd = 'SELECT')
          or (policyname = 'project_assets_test_insert_guard' and cmd = 'INSERT'))) <> 2 then
    raise exception '226b: policies project_assets_test_hidden / project_assets_test_insert_guard were not created as expected';
  end if;
end $$;

commit;
