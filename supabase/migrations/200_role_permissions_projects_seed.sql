-- Migration 200: seed the projects permission keys (task 509a, PR 1)
--
-- Adds one role_permissions row per (role, action) for the six `projects.*` catalog keys:
-- create, delete, archive, merge, manage_members, set_owner. Values = the catalog defaults
-- (src/lib/permissions/catalog.ts) = the pre-509 hard-coded role lists; the seed is generated from
-- the catalog and _docs/task/508-configurable-role-permissions.check.ts asserts they match (it reads
-- migrations 196 + 200). No RLS changes: this PR is API and page keys only, so settings stay narrow-only.
--
-- Requires migration 196 (role_permissions). Idempotent (on conflict do nothing). The history
-- trigger is switched off for the seed so initial values don't show up as changes.
-- WRITTEN, NOT APPLIED. Until it is applied the app uses the catalog defaults (load.ts), which are
-- identical, so nothing changes either way.

begin;

alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'projects.create', 'all', null),
  ('developer', 'projects.create', 'none', null),
  ('marketing', 'projects.create', 'all', null),
  ('hr', 'projects.create', 'none', null),
  ('client', 'projects.create', 'none', null),
  ('pm', 'projects.delete', 'all', null),
  ('developer', 'projects.delete', 'none', null),
  ('marketing', 'projects.delete', 'none', null),
  ('hr', 'projects.delete', 'none', null),
  ('client', 'projects.delete', 'none', null),
  ('pm', 'projects.archive', 'all', null),
  ('developer', 'projects.archive', 'none', null),
  ('marketing', 'projects.archive', 'none', null),
  ('hr', 'projects.archive', 'none', null),
  ('client', 'projects.archive', 'none', null),
  ('pm', 'projects.merge', 'all', null),
  ('developer', 'projects.merge', 'none', null),
  ('marketing', 'projects.merge', 'none', null),
  ('hr', 'projects.merge', 'none', null),
  ('client', 'projects.merge', 'none', null),
  ('pm', 'projects.manage_members', 'all', null),
  ('developer', 'projects.manage_members', 'own', null),
  ('marketing', 'projects.manage_members', 'own', null),
  ('hr', 'projects.manage_members', 'own', null),
  ('client', 'projects.manage_members', 'own', null),
  ('pm', 'projects.set_owner', 'own', null),
  ('developer', 'projects.set_owner', 'own', null),
  ('marketing', 'projects.set_owner', 'own', null),
  ('hr', 'projects.set_owner', 'own', null),
  ('client', 'projects.set_owner', 'own', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

commit;
