-- Task 560 (security) — customer_assets / customer_asset_folders INSERT was `with check (true)`
-- (migration 085): any signed-in user, a client included, could insert rows for any customer through
-- PostgREST with the anon key. Replaces both INSERT policies:
--   customer_assets         → admin, super_admin, pm, marketing   (the roles the assets API allows)
--   customer_asset_folders  → admin, super_admin, pm, marketing, developer, hr  (staff only)
-- Folders stay wider on purpose: the Files tab lazily provisions the system folder tree with the
-- viewer's own client (folders/route.ts GET), so developer/hr viewers insert too. Task 509b PR 2
-- tightens folders further via a permission key; until then developer/hr folder inserts through
-- PostgREST stay possible (staff only, so the client hole is closed).
-- service_role bypasses RLS (zoho-import documents route unaffected). UPDATE/DELETE untouched.
-- No Test User policy applies here: migration 181 only adds restrictive SELECT policies elsewhere.
-- Idempotent. Written, not applied.
-- Apply order: safe either way. If migration 203 (509b PR 2, `customers_rls_converted()`) is already applied, the policy
-- section is skipped with a NOTICE, because 203 supersedes these INSERT policies with `customers.manage_assets` ones.
--
-- ROLLBACK (restores the open policies from migration 085):
--   begin;
--   drop policy if exists "customer_assets_insert" on customer_assets;
--   create policy "customer_assets_insert" on customer_assets for insert to authenticated with check (true);
--   drop policy if exists "customer_asset_folders_insert" on customer_asset_folders;
--   create policy "customer_asset_folders_insert" on customer_asset_folders for insert to authenticated with check (true);
--   commit;

begin;

-- Migration 203 (task 509b PR 2) replaces both INSERT policies with `customers.manage_assets` ones. 203 sorts before
-- 204, so a filename-order apply would run 204 second and put these role lists back (manage_assets would no longer be
-- consulted). 203 creates customers_rls_converted(): when it exists, this migration's policy section is a no-op.
do $$
begin
  if to_regprocedure('public.customers_rls_converted()') is not null then
    raise notice 'Migration 204: migration 203 is applied (customers_rls_converted() exists); its manage_assets INSERT policies stay, nothing changed';
    return;
  end if;

  drop policy if exists "customer_assets_insert" on customer_assets;
  create policy "customer_assets_insert"
    on customer_assets for insert to authenticated
    with check (coalesce(get_my_role(), '') in ('admin', 'super_admin', 'pm', 'marketing'));

  drop policy if exists "customer_asset_folders_insert" on customer_asset_folders;
  create policy "customer_asset_folders_insert"
    on customer_asset_folders for insert to authenticated
    with check (coalesce(get_my_role(), '') in ('admin', 'super_admin', 'pm', 'marketing', 'developer', 'hr'));
end $$;

commit;
