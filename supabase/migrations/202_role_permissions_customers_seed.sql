-- Migration 202: seed the customers permission keys (task 509b, PR 1)
--
-- Adds one role_permissions row per (role, action) for the seven `customers.*` catalog keys: create, edit,
-- manage_contacts, manage_products, manage_projects, reopen_onboarding, manage_assets (35 rows). Values = the
-- catalog defaults (src/lib/permissions/catalog.ts) = the pre-509 hard-coded role lists; the check scripts
-- assert they match. No RLS changes: this PR is API, page and UI keys only, so settings stay narrow-only.
-- (509b PR 2 converts the customers / contacts / customer_products write policies and carries this seed again.)
--
-- Requires migration 196 (role_permissions). Idempotent (on conflict do nothing). The history trigger is
-- switched off for the seed so initial values don't show up as changes.
-- WRITTEN, NOT APPLIED. Until it is applied the app uses the catalog defaults (load.ts), which are identical,
-- so nothing changes either way.

begin;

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

commit;
