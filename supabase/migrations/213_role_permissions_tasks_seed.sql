-- Migration 213: seed the tasks delete/move/assign and time-log view-all permission keys (task 509d, PR 1)
--
-- Adds one role_permissions row per (role, action) for `tasks.delete`, `tasks.move`, `tasks.assign` and
-- `timelogs.view_all` (20 rows). Values = the catalog defaults (src/lib/permissions/catalog.ts) = the pre-509d
-- behaviour (delete / move / assign rode on the edit tier; the Time Logs page's view-all list was
-- admin/super_admin/pm/hr); the check scripts assert they match. No RLS changes: this PR is API, page and UI keys
-- only, so settings stay narrow-only. (509d PR 2 converts the tasks write and time_logs read policies and carries
-- this seed again, so the apply order of the two won't matter.)
--
-- Requires migration 196 (role_permissions). Idempotent (on conflict do nothing). The history trigger is
-- switched off for the seed so initial values don't show up as changes.
-- WRITTEN, NOT APPLIED. Until it is applied the app uses the catalog defaults (load.ts), which are identical,
-- so nothing changes either way.

begin;

alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'tasks.delete', 'all', null),
  ('developer', 'tasks.delete', 'own', null),
  ('marketing', 'tasks.delete', 'none', null),
  ('hr', 'tasks.delete', 'none', null),
  ('client', 'tasks.delete', 'none', null),
  ('pm', 'tasks.move', 'all', null),
  ('developer', 'tasks.move', 'own', null),
  ('marketing', 'tasks.move', 'none', null),
  ('hr', 'tasks.move', 'none', null),
  ('client', 'tasks.move', 'none', null),
  ('pm', 'tasks.assign', 'all', null),
  ('developer', 'tasks.assign', 'own', null),
  ('marketing', 'tasks.assign', 'none', null),
  ('hr', 'tasks.assign', 'none', null),
  ('client', 'tasks.assign', 'none', null),
  ('pm', 'timelogs.view_all', 'all', null),
  ('developer', 'timelogs.view_all', 'own', null),
  ('marketing', 'timelogs.view_all', 'none', null),
  ('hr', 'timelogs.view_all', 'all', null),
  ('client', 'timelogs.view_all', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action in ('tasks.delete', 'tasks.move', 'tasks.assign', 'timelogs.view_all')) < 20 then
    raise exception 'Migration 213: seed rows missing';
  end if;
end $$;

commit;
