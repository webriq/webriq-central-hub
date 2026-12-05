-- 205b (task 562) — MANUAL, REQUIRED companion of migration 205: hide test customers' files in the `customer-assets`
-- storage bucket from non-test users. Fail-loud: it raises (and changes nothing) unless it really created the policy.
--
-- Why manual: on hosted Supabase `storage.objects` is owned by `supabase_storage_admin`. The role that applies
-- migrations (postgres on the pooler) is neither superuser nor a member, so it can't create a policy on that table.
-- Without this step a non-test admin / super_admin / pm / developer can still read a test customer's files straight
-- from the bucket (migration 057's `customer_assets_staff_read`), although every table-level route is closed.
--
-- WHAT IT DOES: one RESTRICTIVE SELECT policy on storage.objects, `to authenticated`, scoped to bucket
-- `customer-assets` (every other bucket is untouched). Object paths are `<customerId>/<projectId>/...`:
--   bucket_id <> 'customer-assets' or not public.is_test_customer((storage.foldername(name))[1]) or public.get_my_is_test_user()
-- A path that doesn't start with a customer id (legacy layout, bare name) is not a test customer, so it stays visible.
-- service_role bypasses RLS: server-side signing (adminClient.createSignedUrl) is unaffected.
--
-- STEPS
--  1. Apply migration 205 first (it creates public.is_test_customer(text) and the table policies; 203 also has the function).
--  2. Run THIS FILE in the Supabase SQL editor as the storage owner. If the editor session isn't an owner, the first
--     DO block raises "not an owner"; then run `set role supabase_storage_admin;` as the first line of the same run
--     (works only where the editor role is a member), or use the fallback:
--  3. FALLBACK: Dashboard → Storage → Policies → `objects` → New policy → "For full customization" (SQL), and paste the
--     `create policy` statement from below (name `customer_assets_test_hidden`, AS RESTRICTIVE, FOR SELECT, TO authenticated).
--  4. Verify: run `_docs/task/562-post-apply-check.sql`. It RAISES if the policy is missing or isn't restrictive/authenticated-only.
--
-- Idempotent. Needs migration 181 + 205 (is_test_customer, get_my_is_test_user).
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop policy if exists customer_assets_test_hidden on storage.objects;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('storage.objects') is null then
    raise exception '205b: storage.objects not found';
  end if;
  if to_regprocedure('public.is_test_customer(text)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception '205b: apply migration 205 (public.is_test_customer) and 181 first';
  end if;
  if not pg_has_role(current_user, (select relowner from pg_class where oid = 'storage.objects'::regclass), 'member') then
    raise exception '205b: % is not an owner of storage.objects; run as the storage owner or use the Storage > Policies fallback (see the header)', current_user;
  end if;
end $$;

drop policy if exists customer_assets_test_hidden on storage.objects;
create policy customer_assets_test_hidden on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'customer-assets' or not public.is_test_customer((storage.foldername(name))[1]) or public.get_my_is_test_user());

-- Fail-loud: the policy must exist, restrictive, for authenticated only.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                   and policyname = 'customer_assets_test_hidden' and permissive = 'RESTRICTIVE' and cmd = 'SELECT' and roles = '{authenticated}') then
    raise exception '205b: policy customer_assets_test_hidden was not created as expected';
  end if;
end $$;

commit;
