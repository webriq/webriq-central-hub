-- Migration 222: seed the Team Performance permission keys (task 520)
--
-- One role_permissions row per (role, action) for nav.team_performance, performance.spot_check and
-- performance.verify_improvement (15 rows). Values = the catalog defaults (src/lib/permissions/catalog.ts);
-- _docs/task/508-configurable-role-permissions.check.ts asserts they match. performance.approve_exception was
-- seeded by migration 219. admin / super_admin always resolve to 'all' through my_permission().
-- No RLS or function changes: the keys are enforced in the API routes (521+), settings stay narrow-only.
--
-- Requires migration 196 (role_permissions). Idempotent (on conflict do nothing); an operator-changed value is kept.
-- The history trigger is off for the seed so initial values don't show up as changes.
-- WRITTEN, NOT APPLIED. Until it is applied the app uses the catalog defaults (load.ts), which are identical.
-- Rollback: delete from public.role_permissions where action in ('nav.team_performance','performance.spot_check','performance.verify_improvement');

begin;

alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'nav.team_performance', 'all', null),
  ('developer', 'nav.team_performance', 'all', null),
  ('marketing', 'nav.team_performance', 'all', null),
  ('hr', 'nav.team_performance', 'all', null),
  ('client', 'nav.team_performance', 'none', null),
  ('pm', 'performance.spot_check', 'all', null),
  ('developer', 'performance.spot_check', 'none', null),
  ('marketing', 'performance.spot_check', 'none', null),
  ('hr', 'performance.spot_check', 'none', null),
  ('client', 'performance.spot_check', 'none', null),
  ('pm', 'performance.verify_improvement', 'all', null),
  ('developer', 'performance.verify_improvement', 'none', null),
  ('marketing', 'performance.verify_improvement', 'none', null),
  ('hr', 'performance.verify_improvement', 'none', null),
  ('client', 'performance.verify_improvement', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

commit;
