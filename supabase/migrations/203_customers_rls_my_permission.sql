-- Migration 203: customers RLS on my_permission() (task 509b, PR 2)
--
-- What it does
--  1. Seeds role_permissions for the seven `customers.*` catalog keys (35 rows = catalog defaults), the same
--     rows as migration 202, so 203 works whatever order 202 and 203 are applied in: SQL my_permission()
--     answers 'none' for a missing row, so without the seed the policies below would lock every non-admin
--     out. Idempotent; the history trigger is off for the seed.
--  2. `customers`: replaces customers_pm_write (ALL for admin/super_admin/pm, migration 084) with
--     INSERT (customers.create), UPDATE (customers.edit or customers.manage_contacts) and DELETE
--     (admin and super_admin ONLY, hard-coded, no key: a hard delete cascades; task 509b Q1).
--     customers_guard_update (BEFORE UPDATE) tells the two update keys apart per column: contact_name /
--     contact_email need manage_contacts, every other column needs edit. Same bypass as 201's guard
--     (current_user not authenticated/anon, and Test Users on is_test rows).
--  3. `contacts` write → customers.manage_contacts; `customer_products` write → customers.manage_products.
--     SELECT policies are untouched (contacts read stays admin/super_admin/pm/developer, out of scope).
--  4. `customer_products` gets Test User RLS like customers (migration 181): a restrictive SELECT policy hides
--     the rows of is_test customers from everyone but Test Users, plus customer_products_test_user_all.
--     is_test_customer() is SECURITY DEFINER, otherwise the customers RLS itself would hide the test
--     customer from the very users it must be hidden from.
--     Migration 205 (task 562) creates the same function: THE TWO BODIES AND THEIR GRANTS (revoke from public/anon,
--     execute for authenticated + service_role) MUST STAY IDENTICAL.
--  5. `customer_assets` / `customer_asset_folders` writes → customers.manage_assets:
--       INSERT: the key (replaces 204's role lists; same default set: admin/super_admin/pm/marketing).
--       UPDATE / DELETE: the existing visibility branches (085: admin, unrestricted, allowed_roles,
--       allowed_user_ids) AND the key. Before this, ANY signed-in user (a client included) could
--       update/delete another customer's unrestricted file through PostgREST. SELECT is untouched.
--     Folders: developer/hr lose folder INSERT. The Files tab no longer provisions the system tree with the
--     viewer's own client (folders GET uses adminClient after a staff check).
--  6. customers_rls_converted(): marker the app probes before Settings may widen the `customers.*` keys.
--
-- Deliberate changes vs today (defaults): pm can no longer hard-delete a customer row through RLS (there is
-- no such API route); developer/hr/client can no longer update/delete assets or folders, nor developer/hr
-- insert folders. Everything else is identical for every role.
--
-- Apply order: 196, 181, 201, then 202 and 203 (either order). 204 (task 560) is independent but should be
-- applied BEFORE 203: it recreates customer_assets_insert / customer_asset_folders_insert on role lists, so
-- applying it after 203 would undo section 5's INSERT policies (re-run section 5 then).
-- Rollback order: if migration 205 (task 562) is applied, roll it back BEFORE 203 (203's rollback drops is_test_customer(), which 205's policies use).
-- Requires 196 (role_permissions, my_permission) and 181 (customers.is_test, get_my_is_test_user).
-- WRITTEN, NOT APPLIED. Before it is applied the app runs on the old RLS and narrow-only settings.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists customers_guard_update on public.customers;
-- drop function if exists public.customers_guard_update();
-- drop policy if exists customers_insert on public.customers;
-- drop policy if exists customers_update on public.customers;
-- drop policy if exists customers_delete on public.customers;
-- create policy "customers_pm_write" on public.customers for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- drop policy if exists contacts_write on public.contacts;
-- create policy "contacts_pm_write" on public.contacts for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- drop policy if exists customer_products_write on public.customer_products;
-- create policy "customer_products_pm_write" on public.customer_products for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm'));
-- drop policy if exists customer_products_test_hidden on public.customer_products;
-- drop policy if exists customer_products_test_user_all on public.customer_products;
-- drop function if exists public.is_test_customer(text);
-- -- if migration 205 (task 562) is applied, roll back 205 BEFORE this drop: its policies still use is_test_customer()
-- -- assets + folders: back to 085's update/delete (visibility branches only, with check (true) on update)
-- -- and 204's insert role lists:
-- do $rb$ declare t text; begin
--   foreach t in array array['customer_assets', 'customer_asset_folders'] loop
--     execute format('drop policy if exists "%1$s_update" on %1$s', t);
--     execute format('drop policy if exists "%1$s_delete" on %1$s', t);
--     execute format($p$create policy "%1$s_update" on %1$s for update to authenticated using (
--       get_my_role() in ('admin','super_admin')
--       or ((allowed_roles is null or array_length(allowed_roles, 1) is null) and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null))
--       or (allowed_roles is not null and get_my_role() = any(allowed_roles))
--       or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids))) with check (true)$p$, t);
--     execute format($p$create policy "%1$s_delete" on %1$s for delete to authenticated using (
--       get_my_role() in ('admin','super_admin')
--       or ((allowed_roles is null or array_length(allowed_roles, 1) is null) and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null))
--       or (allowed_roles is not null and get_my_role() = any(allowed_roles))
--       or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)))$p$, t);
--   end loop;
-- end $rb$;
-- drop policy if exists "customer_assets_insert" on public.customer_assets;
-- create policy "customer_assets_insert" on public.customer_assets for insert to authenticated
--   with check (coalesce(get_my_role(), '') in ('admin', 'super_admin', 'pm', 'marketing'));
-- drop policy if exists "customer_asset_folders_insert" on public.customer_asset_folders;
-- create policy "customer_asset_folders_insert" on public.customer_asset_folders for insert to authenticated
--   with check (coalesce(get_my_role(), '') in ('admin', 'super_admin', 'pm', 'marketing', 'developer', 'hr'));
-- drop function if exists public.customers_rls_converted();
-- delete from public.role_permissions where action like 'customers.%';
-- then re-apply migration 202 (restores its 35 default rows). Clearing the rows also drops any widened
-- cell, which the old RLS would reject. The history trigger logs the deletes; that is fine.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.role_permissions') is null or to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 203 needs migration 196 (role_permissions, my_permission) applied first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'is_test')
     or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 203 needs migration 181 (customers.is_test, get_my_is_test_user) applied first';
  end if;
  if to_regclass('public.contacts') is null or to_regclass('public.customer_products') is null
     or to_regclass('public.customer_assets') is null or to_regclass('public.customer_asset_folders') is null then
    raise exception 'Migration 203: contacts / customer_products / customer_assets / customer_asset_folders missing';
  end if;
end $$;

-- ── 1. Seed ───────────────────────────────────────────────────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'customers.create', 'all', null),
  ('developer', 'customers.create', 'none', null),
  ('marketing', 'customers.create', 'none', null),
  ('hr', 'customers.create', 'none', null),
  ('client', 'customers.create', 'none', null),
  ('pm', 'customers.edit', 'all', null),
  ('developer', 'customers.edit', 'none', null),
  ('marketing', 'customers.edit', 'none', null),
  ('hr', 'customers.edit', 'none', null),
  ('client', 'customers.edit', 'none', null),
  ('pm', 'customers.manage_contacts', 'all', null),
  ('developer', 'customers.manage_contacts', 'none', null),
  ('marketing', 'customers.manage_contacts', 'none', null),
  ('hr', 'customers.manage_contacts', 'none', null),
  ('client', 'customers.manage_contacts', 'none', null),
  ('pm', 'customers.manage_products', 'all', null),
  ('developer', 'customers.manage_products', 'none', null),
  ('marketing', 'customers.manage_products', 'none', null),
  ('hr', 'customers.manage_products', 'none', null),
  ('client', 'customers.manage_products', 'none', null),
  ('pm', 'customers.manage_projects', 'all', null),
  ('developer', 'customers.manage_projects', 'none', null),
  ('marketing', 'customers.manage_projects', 'none', null),
  ('hr', 'customers.manage_projects', 'none', null),
  ('client', 'customers.manage_projects', 'none', null),
  ('pm', 'customers.reopen_onboarding', 'all', null),
  ('developer', 'customers.reopen_onboarding', 'none', null),
  ('marketing', 'customers.reopen_onboarding', 'none', null),
  ('hr', 'customers.reopen_onboarding', 'none', null),
  ('client', 'customers.reopen_onboarding', 'none', null),
  ('pm', 'customers.manage_assets', 'all', null),
  ('developer', 'customers.manage_assets', 'none', null),
  ('marketing', 'customers.manage_assets', 'all', null),
  ('hr', 'customers.manage_assets', 'none', null),
  ('client', 'customers.manage_assets', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action like 'customers.%') < 35 then
    raise exception 'Migration 203: customers.* seed rows missing';
  end if;
end $$;

-- ── 2. customers ──────────────────────────────────────────────────────────────
drop policy if exists "customers_pm_write" on public.customers;
drop policy if exists customers_insert on public.customers;
drop policy if exists customers_update on public.customers;
drop policy if exists customers_delete on public.customers;

create policy customers_insert on public.customers for insert to authenticated
  with check ((select my_permission('customers.create')) <> 'none');

-- Either update key reaches the row; customers_guard_update decides per column.
create policy customers_update on public.customers for update to authenticated
  using ((select my_permission('customers.edit')) <> 'none' or (select my_permission('customers.manage_contacts')) <> 'none')
  with check ((select my_permission('customers.edit')) <> 'none' or (select my_permission('customers.manage_contacts')) <> 'none');

-- Hard delete: admin and super_admin only (task 509b Q1). Locked rule, not a catalog key.
create policy customers_delete on public.customers for delete to authenticated
  using (get_my_role() in ('admin', 'super_admin'));

create or replace function public.customers_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_deny text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if old.is_test and get_my_is_test_user() then
    return new;
  end if;

  -- The primary contact columns are manage_contacts; every other changed column is a plain edit.
  if (v_new - 'contact_name' - 'contact_email' - 'updated_at') is distinct from (v_old - 'contact_name' - 'contact_email' - 'updated_at')
     and (select my_permission('customers.edit')) = 'none' then
    v_deny := 'edit customers';
  end if;
  if v_deny is null
     and ((v_new -> 'contact_name') is distinct from (v_old -> 'contact_name') or (v_new -> 'contact_email') is distinct from (v_old -> 'contact_email'))
     and (select my_permission('customers.manage_contacts')) = 'none' then
    v_deny := 'edit customer contacts';
  end if;

  if v_deny is not null then
    raise exception 'Your role is not permitted to %', v_deny using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists customers_guard_update on public.customers;
create trigger customers_guard_update
  before update on public.customers
  for each row execute function public.customers_guard_update();

-- ── 3. contacts / customer_products writes ────────────────────────────────────
drop policy if exists "contacts_pm_write" on public.contacts;
drop policy if exists contacts_write on public.contacts;
create policy contacts_write on public.contacts for all to authenticated
  using ((select my_permission('customers.manage_contacts')) <> 'none')
  with check ((select my_permission('customers.manage_contacts')) <> 'none');

drop policy if exists "customer_products_pm_write" on public.customer_products;
drop policy if exists customer_products_write on public.customer_products;
create policy customer_products_write on public.customer_products for all to authenticated
  using ((select my_permission('customers.manage_products')) <> 'none')
  with check ((select my_permission('customers.manage_products')) <> 'none');

-- ── 4. customer_products: Test User RLS (same model as migration 181's customers policies) ──
create or replace function public.is_test_customer(p_customer_id text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select is_test from public.customers where customer_id = p_customer_id), false)
$$;
revoke all on function public.is_test_customer(text) from public, anon;
grant execute on function public.is_test_customer(text) to authenticated, service_role;

drop policy if exists customer_products_test_hidden on public.customer_products;
create policy customer_products_test_hidden on public.customer_products as restrictive for select to authenticated
  using (not is_test_customer(customer_id) or get_my_is_test_user());

drop policy if exists customer_products_test_user_all on public.customer_products;
create policy customer_products_test_user_all on public.customer_products for all to authenticated
  using (is_test_customer(customer_id) and get_my_is_test_user())
  with check (is_test_customer(customer_id) and get_my_is_test_user());

-- ── 5. customer_assets / customer_asset_folders writes → customers.manage_assets ──
drop policy if exists "customer_assets_insert" on public.customer_assets;
create policy "customer_assets_insert"
  on public.customer_assets for insert to authenticated
  with check ((select my_permission('customers.manage_assets')) <> 'none');

drop policy if exists "customer_assets_update" on public.customer_assets;
create policy "customer_assets_update"
  on public.customer_assets for update to authenticated
  using (
    (get_my_role() in ('admin', 'super_admin')
    or (
      (allowed_roles is null or array_length(allowed_roles, 1) is null)
      and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null)
    )
    or (allowed_roles is not null and get_my_role() = any(allowed_roles))
    or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)))
    and (select my_permission('customers.manage_assets')) <> 'none'
  )
  with check ((select my_permission('customers.manage_assets')) <> 'none');

drop policy if exists "customer_assets_delete" on public.customer_assets;
create policy "customer_assets_delete"
  on public.customer_assets for delete to authenticated
  using (
    (get_my_role() in ('admin', 'super_admin')
    or (
      (allowed_roles is null or array_length(allowed_roles, 1) is null)
      and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null)
    )
    or (allowed_roles is not null and get_my_role() = any(allowed_roles))
    or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)))
    and (select my_permission('customers.manage_assets')) <> 'none'
  );

drop policy if exists "customer_asset_folders_insert" on public.customer_asset_folders;
create policy "customer_asset_folders_insert"
  on public.customer_asset_folders for insert to authenticated
  with check ((select my_permission('customers.manage_assets')) <> 'none');

drop policy if exists "customer_asset_folders_update" on public.customer_asset_folders;
create policy "customer_asset_folders_update"
  on public.customer_asset_folders for update to authenticated
  using (
    (get_my_role() in ('admin', 'super_admin')
    or (
      (allowed_roles is null or array_length(allowed_roles, 1) is null)
      and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null)
    )
    or (allowed_roles is not null and get_my_role() = any(allowed_roles))
    or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)))
    and (select my_permission('customers.manage_assets')) <> 'none'
  )
  with check ((select my_permission('customers.manage_assets')) <> 'none');

drop policy if exists "customer_asset_folders_delete" on public.customer_asset_folders;
create policy "customer_asset_folders_delete"
  on public.customer_asset_folders for delete to authenticated
  using (
    (get_my_role() in ('admin', 'super_admin')
    or (
      (allowed_roles is null or array_length(allowed_roles, 1) is null)
      and (allowed_user_ids is null or array_length(allowed_user_ids, 1) is null)
    )
    or (allowed_roles is not null and get_my_role() = any(allowed_roles))
    or (allowed_user_ids is not null and auth.uid() = any(allowed_user_ids)))
    and (select my_permission('customers.manage_assets')) <> 'none'
  );

-- ── 6. Marker for the app's widening probe ────────────────────────────────────
create or replace function public.customers_rls_converted()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.customers_rls_converted() from public, anon;
grant execute on function public.customers_rls_converted() to authenticated;

commit;
