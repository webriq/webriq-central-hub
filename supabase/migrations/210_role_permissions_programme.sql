-- Migration 210 (renumbered from 198 at the merge with main): role permissions `programme.start` and `programme.jump_phase`
--
-- Seeds the two Programme catalog keys (src/lib/permissions/catalog.ts) with their defaults: pm and
-- marketing may, everyone else may not. admin / super_admin are never stored (always full access).
--   programme.start      — Start a programme from the Timeline, or start/schedule it at a later phase
--   programme.jump_phase — Timeline "Jump to phase" on a running programme
-- The API routes write the phase rows with the service role after the check, so no RLS change is needed.
--
-- WRITTEN, NOT APPLIED. Requires migration 196. Until applied the app uses the catalog defaults.
-- Safe to re-run: on conflict do nothing.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- delete from public.role_permissions where action in ('programme.start', 'programme.jump_phase');
-- ────────────────────────────────────────────────────────────────────────────

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'programme.start', 'all', null),
  ('developer', 'programme.start', 'none', null),
  ('marketing', 'programme.start', 'all', null),
  ('hr', 'programme.start', 'none', null),
  ('client', 'programme.start', 'none', null),
  ('pm', 'programme.jump_phase', 'all', null),
  ('developer', 'programme.jump_phase', 'none', null),
  ('marketing', 'programme.jump_phase', 'all', null),
  ('hr', 'programme.jump_phase', 'none', null),
  ('client', 'programme.jump_phase', 'none', null)
on conflict (role, action) do nothing;
