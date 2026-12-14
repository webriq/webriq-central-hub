-- Migration 247: seed the programme write permission keys (task 509e, PR 2a)
--
-- Adds one role_permissions row per (role, action) for five Programme keys (25 rows):
--   programme.add_deliverables     — pm + marketing (admin / super_admin are never stored)
--   programme.update_deliverables  — marketing only
--   programme.reschedule           — marketing only
--   programme.complete_phase       — marketing only
--   programme.edit_wizard_data     — marketing only
-- Values = the catalog defaults (src/lib/permissions/catalog.ts) = the pre-509e hard-coded WRITE_ROLES of the programme
-- routes; the check scripts assert they match. No RLS change: Hub pages and API only, so settings stay narrow-only
-- (no ceiling). The kickoff date and delay-note routes keep their own lists (note-rules.ts).
--
-- Requires migration 196 (role_permissions). Idempotent (on conflict do nothing). The history trigger is switched off
-- for the seed so initial values don't show up as changes.
-- WRITTEN, NOT APPLIED. Until it is applied the app uses the catalog defaults (load.ts), which are identical.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- delete from public.role_permissions where action in ('programme.add_deliverables', 'programme.update_deliverables', 'programme.reschedule', 'programme.complete_phase', 'programme.edit_wizard_data');
-- ────────────────────────────────────────────────────────────────────────────

begin;

alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'programme.add_deliverables', 'all', null),
  ('developer', 'programme.add_deliverables', 'none', null),
  ('marketing', 'programme.add_deliverables', 'all', null),
  ('hr', 'programme.add_deliverables', 'none', null),
  ('client', 'programme.add_deliverables', 'none', null),
  ('pm', 'programme.update_deliverables', 'none', null),
  ('developer', 'programme.update_deliverables', 'none', null),
  ('marketing', 'programme.update_deliverables', 'all', null),
  ('hr', 'programme.update_deliverables', 'none', null),
  ('client', 'programme.update_deliverables', 'none', null),
  ('pm', 'programme.reschedule', 'none', null),
  ('developer', 'programme.reschedule', 'none', null),
  ('marketing', 'programme.reschedule', 'all', null),
  ('hr', 'programme.reschedule', 'none', null),
  ('client', 'programme.reschedule', 'none', null),
  ('pm', 'programme.complete_phase', 'none', null),
  ('developer', 'programme.complete_phase', 'none', null),
  ('marketing', 'programme.complete_phase', 'all', null),
  ('hr', 'programme.complete_phase', 'none', null),
  ('client', 'programme.complete_phase', 'none', null),
  ('pm', 'programme.edit_wizard_data', 'none', null),
  ('developer', 'programme.edit_wizard_data', 'none', null),
  ('marketing', 'programme.edit_wizard_data', 'all', null),
  ('hr', 'programme.edit_wizard_data', 'none', null),
  ('client', 'programme.edit_wizard_data', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action in ('programme.add_deliverables', 'programme.update_deliverables', 'programme.reschedule', 'programme.complete_phase', 'programme.edit_wizard_data')) < 25 then
    raise exception 'Migration 247: seed rows missing';
  end if;
end $$;

commit;
