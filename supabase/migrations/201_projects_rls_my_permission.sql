-- Migration 201: projects RLS on my_permission() (task 509a, PR 2)
--
-- What it does
--  1. Seeds role_permissions for the ten `projects.*` catalog keys (50 rows = catalog defaults). It
--     includes migration 200's six keys, so 201 works whatever order 200 and 201 are applied in: SQL
--     my_permission() answers 'none' for a missing row, so without the seed the policies below would
--     lock every non-admin out. Idempotent (on conflict do nothing); the history trigger is off for the seed.
--  2. `projects`: replaces projects_pm_write (ALL for admin/super_admin/pm/marketing, migration 060) with
--     separate INSERT / UPDATE / DELETE policies on my_permission(). SELECT policies are untouched.
--  3. projects_guard_update (BEFORE UPDATE): one UPDATE policy can't tell edit / tags / archive / delete
--     apart (delete and archive are status updates), so the trigger checks them per column and transition.
--     Bypassed for anything that isn't `authenticated`/`anon` (service_role = adminClient, postgres, cron,
--     SECURITY DEFINER functions) and for Test Users on is_test rows (migration 181 gives them full access).
--  4. project_phases_write / project_deliverables_write (migration 160): ONLY the `source <> 'programme'`
--     branch moves to my_permission('projects.manage_milestones' / 'projects.manage_tasklists'). The
--     programme branch is byte-for-byte the 160 text. Task 429 starts from this text, not 160's.
--  5. projects_rls_converted(): marker the app probes before it lets Settings widen these keys.
--
-- Defaults reproduce today's access, with two deliberate tightenings for marketing (the API already
-- refuses both): marketing can no longer archive / soft-delete a project or hard-delete a row through RLS.
-- projects.delete and projects.archive are pm only by default.
--
-- Requires 196 (role_permissions, my_permission) and 181 (projects.is_test, get_my_is_test_user).
-- WRITTEN, NOT APPLIED. Before it is applied the app runs on the old RLS and narrow-only settings.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists projects_guard_update on public.projects;
-- drop function if exists public.projects_guard_update();
-- drop policy if exists projects_insert on public.projects;
-- drop policy if exists projects_update on public.projects;
-- drop policy if exists projects_delete on public.projects;
-- create policy "projects_pm_write" on public.projects for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm', 'marketing'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm', 'marketing'));
-- drop policy if exists project_phases_write on public.project_phases;
-- create policy project_phases_write on public.project_phases for all to authenticated
--   using ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm'))
--       or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
--   with check ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm'))
--            or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));
-- drop policy if exists project_deliverables_write on public.project_deliverables;
-- create policy project_deliverables_write on public.project_deliverables for all to authenticated
--   using ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm'))
--       or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
--   with check ((source <> 'programme' and get_my_role() in ('admin', 'super_admin', 'pm'))
--            or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));
-- drop function if exists public.projects_rls_converted();
-- delete from public.role_permissions where action like 'projects.%';
-- then re-apply migration 200 (restores its 30 default rows). Clearing the rows also drops any widened
-- cell, which the old RLS would reject. The history trigger logs the deletes; that is fine.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.role_permissions') is null or to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 201 needs migration 196 (role_permissions, my_permission) applied first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'projects' and column_name = 'is_test') then
    raise exception 'Migration 201 needs migration 181 (projects.is_test) applied first';
  end if;
  if to_regclass('public.project_phases') is null or to_regclass('public.project_deliverables') is null then
    raise exception 'Migration 201 needs migration 160 (project_phases, project_deliverables) applied first';
  end if;
end $$;

-- ── 1. Seed ───────────────────────────────────────────────────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'projects.create', 'all', null),
  ('developer', 'projects.create', 'none', null),
  ('marketing', 'projects.create', 'all', null),
  ('hr', 'projects.create', 'none', null),
  ('client', 'projects.create', 'none', null),
  ('pm', 'projects.edit', 'all', null),
  ('developer', 'projects.edit', 'none', null),
  ('marketing', 'projects.edit', 'all', null),
  ('hr', 'projects.edit', 'none', null),
  ('client', 'projects.edit', 'none', null),
  ('pm', 'projects.manage_tags', 'all', null),
  ('developer', 'projects.manage_tags', 'none', null),
  ('marketing', 'projects.manage_tags', 'all', null),
  ('hr', 'projects.manage_tags', 'none', null),
  ('client', 'projects.manage_tags', 'none', null),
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
  ('client', 'projects.set_owner', 'own', null),
  ('pm', 'projects.manage_milestones', 'all', null),
  ('developer', 'projects.manage_milestones', 'none', null),
  ('marketing', 'projects.manage_milestones', 'none', null),
  ('hr', 'projects.manage_milestones', 'none', null),
  ('client', 'projects.manage_milestones', 'none', null),
  ('pm', 'projects.manage_tasklists', 'all', null),
  ('developer', 'projects.manage_tasklists', 'none', null),
  ('marketing', 'projects.manage_tasklists', 'none', null),
  ('hr', 'projects.manage_tasklists', 'none', null),
  ('client', 'projects.manage_tasklists', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action like 'projects.%') < 50 then
    raise exception 'Migration 201: projects.* seed rows missing';
  end if;
end $$;

-- ── 2. projects policies ──────────────────────────────────────────────────────
drop policy if exists "projects_pm_write" on public.projects;
drop policy if exists projects_insert on public.projects;
drop policy if exists projects_update on public.projects;
drop policy if exists projects_delete on public.projects;

create policy projects_insert on public.projects for insert to authenticated
  with check ((select my_permission('projects.create')) <> 'none');

-- Anyone with any of the update-type actions may reach the row; projects_guard_update decides per column.
create policy projects_update on public.projects for update to authenticated
  using ((select my_permission('projects.edit')) <> 'none' or (select my_permission('projects.manage_tags')) <> 'none'
      or (select my_permission('projects.archive')) <> 'none' or (select my_permission('projects.delete')) <> 'none')
  with check ((select my_permission('projects.edit')) <> 'none' or (select my_permission('projects.manage_tags')) <> 'none'
      or (select my_permission('projects.archive')) <> 'none' or (select my_permission('projects.delete')) <> 'none');

create policy projects_delete on public.projects for delete to authenticated
  using ((select my_permission('projects.delete')) <> 'none');

-- ── 3. Guard trigger ──────────────────────────────────────────────────────────
create or replace function public.projects_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_deny text;
begin
  -- Not an end-user session: service_role (adminClient), postgres, cron, SECURITY DEFINER functions.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  -- Test Users have full access to test rows (migration 181).
  if old.is_test and get_my_is_test_user() then
    return new;
  end if;

  -- Each changed aspect needs its own key; they are independent checks (archived → deleted flips both flags).
  if (old.status = 'archived') is distinct from (new.status = 'archived')
     and (select my_permission('projects.archive')) = 'none' then
    v_deny := 'archive or restore projects';
  end if;
  if v_deny is null and (old.status = 'deleted') is distinct from (new.status = 'deleted')
     and (select my_permission('projects.delete')) = 'none' then
    v_deny := 'delete projects';
  end if;
  -- A status change that touches neither flag (active ⇄ on_hold ⇄ completed) is a plain edit.
  if v_deny is null and new.status is distinct from old.status
     and (old.status = 'archived') = (new.status = 'archived')
     and (old.status = 'deleted') = (new.status = 'deleted')
     and (select my_permission('projects.edit')) = 'none' then
    v_deny := 'edit projects';
  end if;

  if v_deny is null and new.tags is distinct from old.tags
     and (select my_permission('projects.manage_tags')) = 'none' then
    v_deny := 'change project tags';
  end if;

  -- Every other column is a plain edit.
  if v_deny is null
     and (to_jsonb(new) - 'tags' - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'tags' - 'status' - 'updated_at')
     and (select my_permission('projects.edit')) = 'none' then
    v_deny := 'edit projects';
  end if;

  if v_deny is not null then
    raise exception 'Your role is not permitted to %', v_deny using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists projects_guard_update on public.projects;
create trigger projects_guard_update
  before update on public.projects
  for each row execute function public.projects_guard_update();

-- ── 4. project_phases / project_deliverables: non-programme branch only ───────
drop policy if exists project_phases_write on public.project_phases;
create policy project_phases_write on public.project_phases for all to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
      or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
  with check ((source <> 'programme' and (select my_permission('projects.manage_milestones')) <> 'none')
           or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));

drop policy if exists project_deliverables_write on public.project_deliverables;
create policy project_deliverables_write on public.project_deliverables for all to authenticated
  using ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
      or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')))
  with check ((source <> 'programme' and (select my_permission('projects.manage_tasklists')) <> 'none')
           or (source = 'programme' and get_my_role() in ('admin', 'super_admin', 'marketing')));

-- ── 5. Marker for the app's widening probe ────────────────────────────────────
create or replace function public.projects_rls_converted()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.projects_rls_converted() from public, anon;
grant execute on function public.projects_rls_converted() to authenticated;

commit;
