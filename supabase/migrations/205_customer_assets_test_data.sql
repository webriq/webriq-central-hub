-- Migration 205: hide test customers' assets and folders from non-test users (task 562)
--
-- Migration 181 hides is_test customers/projects (and their tasks/tickets) from everyone but Test Users;
-- migration 203 did the same for customer_products. customer_assets and customer_asset_folders had no customer
-- join in their RLS, so files and folders of an is_test customer stayed visible to non-test staff, and the
-- `customer-assets` storage bucket let admin/super_admin/pm/developer read any object directly.
--
-- What it does (same model as 181's customers policies)
--  1. is_test_customer(text): SECURITY DEFINER lookup of customers.is_test. It must bypass RLS: the customers
--     RLS already hides a test customer from the users it must hide its files from, so an inline subquery would
--     see nothing and leak. An unknown id (NULL, a path that doesn't start with a customer id) is false.
--     THE BODY AND THE GRANTS (revoke from public/anon, execute for authenticated + service_role) MUST STAY IDENTICAL to migration 203 section 4 (203 creates the same function; whichever runs
--     last wins, so a drift would silently change behaviour). 205 recreates it so it does not depend on 203.
--  2. customer_assets / customer_asset_folders, per table:
--       <t>_test_hidden        RESTRICTIVE SELECT  not is_test_customer(customer_id) or get_my_is_test_user()
--                              (admins included in the hiding; also stops non-test users using a test
--                              customer's rows as UPDATE / DELETE targets)
--       <t>_test_insert_guard  RESTRICTIVE INSERT  same check, so a non-test pm/marketing user can't blind-insert
--                              into a test customer (migration 203's INSERT policy only needs manage_assets)
--       <t>_test_user_all      PERMISSIVE ALL      is_test_customer(customer_id) and get_my_is_test_user()
--                              Test Users get full access to a test customer's files without manage_assets and
--                              without the allowed_roles / allowed_user_ids branches (as in 181 / 201 / 203).
--  3. NOT in this file: the `storage.objects` policy lives in supabase/manual/205b_customer_assets_storage_test_hidden.sql.
--     On hosted Supabase `storage.objects` is owned by `supabase_storage_admin`; the role that applies migrations
--     (postgres on the pooler) can't create a policy on it, so that step has to be run by hand as an owner (or created
--     in Storage → Policies). **THAT MANUAL STEP IS REQUIRED**: without it a non-test admin/super_admin/pm/developer can
--     still read a test customer's files straight from the `customer-assets` bucket (migration 057's staff policy), even
--     though every table-level route is closed. Verify with `_docs/task/562-post-apply-check.sql` (it raises if missing).
--     The `onboarding-assets` bucket has its own public-read policy (migration 005): a separate finding, not touched.
--
-- Real customers are unchanged for every role (is_test_customer is false for them).
-- Requires migration 181 (customers.is_test, get_my_is_test_user). Independent of 203 (see 1).
-- Idempotent. WRITTEN, NOT APPLIED.
--
-- Apply order: after 181; independent of 203. Then run the manual step above. Rollback order: 205 before 203.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop policy if exists customer_assets_test_hidden on public.customer_assets;
-- drop policy if exists customer_assets_test_insert_guard on public.customer_assets;
-- drop policy if exists customer_assets_test_user_all on public.customer_assets;
-- drop policy if exists customer_asset_folders_test_hidden on public.customer_asset_folders;
-- drop policy if exists customer_asset_folders_test_insert_guard on public.customer_asset_folders;
-- drop policy if exists customer_asset_folders_test_user_all on public.customer_asset_folders;
-- -- keep is_test_customer(): migration 203's customer_products policies use it.
-- -- Roll 205 back BEFORE 203: 203's rollback drops is_test_customer(), which errors while 205's policies still use it.
-- -- If 205b was applied, run its rollback block too.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'is_test')
     or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 205 needs migration 181 (customers.is_test, get_my_is_test_user) applied first';
  end if;
  if to_regclass('public.customer_assets') is null or to_regclass('public.customer_asset_folders') is null then
    raise exception 'Migration 205: customer_assets / customer_asset_folders missing';
  end if;
end $$;

-- ── 1. Helper (identical to migration 203 section 4, grants included) ──────────────────────────
create or replace function public.is_test_customer(p_customer_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select is_test from public.customers where customer_id = p_customer_id), false)
$$;
revoke all on function public.is_test_customer(text) from public, anon;
grant execute on function public.is_test_customer(text) to authenticated, service_role;

-- ── 2. customer_assets / customer_asset_folders ───────────────────────────────
drop policy if exists customer_assets_test_hidden on public.customer_assets;
create policy customer_assets_test_hidden on public.customer_assets as restrictive for select to authenticated
  using (not is_test_customer(customer_id) or get_my_is_test_user());
drop policy if exists customer_assets_test_insert_guard on public.customer_assets;
create policy customer_assets_test_insert_guard on public.customer_assets as restrictive for insert to authenticated
  with check (not is_test_customer(customer_id) or get_my_is_test_user());
drop policy if exists customer_assets_test_user_all on public.customer_assets;
create policy customer_assets_test_user_all on public.customer_assets for all to authenticated
  using (is_test_customer(customer_id) and get_my_is_test_user())
  with check (is_test_customer(customer_id) and get_my_is_test_user());

drop policy if exists customer_asset_folders_test_hidden on public.customer_asset_folders;
create policy customer_asset_folders_test_hidden on public.customer_asset_folders as restrictive for select to authenticated
  using (not is_test_customer(customer_id) or get_my_is_test_user());
drop policy if exists customer_asset_folders_test_insert_guard on public.customer_asset_folders;
create policy customer_asset_folders_test_insert_guard on public.customer_asset_folders as restrictive for insert to authenticated
  with check (not is_test_customer(customer_id) or get_my_is_test_user());
drop policy if exists customer_asset_folders_test_user_all on public.customer_asset_folders;
create policy customer_asset_folders_test_user_all on public.customer_asset_folders for all to authenticated
  using (is_test_customer(customer_id) and get_my_is_test_user())
  with check (is_test_customer(customer_id) and get_my_is_test_user());

commit;
