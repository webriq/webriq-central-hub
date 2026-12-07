-- Migration 226: hide test projects' attachment rows from non-test users (task 573, follow-up of 572 / migration 225)
--
-- 181 hides test customers' projects, tasks and tickets, and 225 hides test threads' attachments. The `attachments` rows of
-- test-project work (entity_type task | issue | comment | project) stayed readable to every staff role through 048's
-- attachments_staff_read, and their files in the `project-assets` bucket through 115's project_assets_staff_read. The Hub's own
-- routes already 404 (they look the parent up with the session client first), so the gap is direct PostgREST / Storage access.
--
-- What it does
--  1. is_test_attachment_parent(entity_type, entity_id): SECURITY DEFINER, "does this attachment belong to a test project".
--       task -> tasks.project_id      issue -> tickets.project_id (`issues` was renamed to `tickets`, 147)      project -> projects.id
--       comment -> task_comments.task_id -> tasks.project_id, else ticket_comments.ticket_id -> tickets.project_id
--     then 181's is_test_project(). Anything it can't resolve (orphan parent, no project, other types incl. inbox_message,
--     which 225 handles) is false: it stays visible. DEFINER for the same reason as 215/225: a lookup under the caller's RLS
--     would not find a hidden parent and would call it "not test" (a leak). Every lookup is by primary key.
--  2. is_test_project_asset_path(text): SECURITY DEFINER, for the storage policy in the manual step 226b. True when
--       * the path is `tasks/<uuid>/…`, `issues/<uuid>/…` or `comments/<uuid>/…` and that parent is in a test project, or
--       * an attachments row with that storage_path (zoho/<zohoId>/… imports and any registered path) has a test-project parent.
--     It returns false at once while no customer and no project is is_test, so the bucket pays almost nothing then. The uuid
--     cast sits inside a CASE guarded by a regex, never behind an AND (evaluation order isn't guaranteed).
--     Production has 2 test projects, so the helper runs per object there: tasks / tickets / task_comments / ticket_comments are
--     read by primary key and the path lookup uses attachments_storage_path_idx (225), so each call is a few index probes.
--  3. attachments_storage_path_idx: created if 225 hasn't (idempotent).
--  4. attachments: two RESTRICTIVE policies to authenticated (same shape as 215 / 225):
--       attachments_test_parent_hidden        SELECT  not is_test_attachment_parent(entity_type, entity_id) or get_my_is_test_user()
--       attachments_test_parent_insert_guard  INSERT  the same check (no blind insert onto a test project's task / ticket / comment)
--     A restrictive SELECT also limits which rows UPDATE and DELETE can target. 225's inbox policies are untouched.
--  Test Users: restrictive policies only, no permissive Test User policy. A Test User keeps exactly their role's current access
--  (048's attachments role lists, 115's bucket role lists; 048 / 117 are not changed). service_role (adminClient) bypasses RLS.
--
-- KNOWN LIMITS (accepted, task 573)
--   * the public `task-content` bucket is public by design and is not covered;
--   * `project-assets/stackshift-orders/incoming/…` objects have no parent mapping and stay visible;
--   * attachments rows with an empty storage_path have no file to protect (their row is still hidden by parent).
--
-- The STORAGE half is a manual step: supabase/manual/226b_project_assets_storage_test_hidden.sql (storage.objects is owned by
-- supabase_storage_admin; same reason as 205b / 225b). Verify both with _docs/task/573-post-apply-check.sql.
-- Requires 181 (is_test_project, get_my_is_test_user, customers.is_test, projects.is_test). Idempotent. WRITTEN, NOT APPLIED.
-- Production 2026-12-07: 2 test projects; 5 attachments rows and 5 project-assets objects (4 tasks/, 1 comments/) become hidden from non-Test Users.
--
-- ─── Rollback (verbatim; run 226b's rollback first if 226b was applied: its policy calls the path helper) ─────
-- drop policy if exists attachments_test_parent_hidden on public.attachments;
-- drop policy if exists attachments_test_parent_insert_guard on public.attachments;
-- drop function if exists public.is_test_project_asset_path(text);
-- drop function if exists public.is_test_attachment_parent(text, uuid);
-- ────────────────────────────────────────────────────────────────────────────
-- (attachments_storage_path_idx is shared with 225 and is deliberately NOT dropped here.)

begin;

do $$
begin
  if to_regprocedure('public.is_test_project(uuid)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 226 needs migration 181 (is_test_project, get_my_is_test_user) applied first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'is_test')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'projects' and column_name = 'is_test') then
    raise exception 'Migration 226 needs customers.is_test and projects.is_test (migration 181)';
  end if;
  if to_regclass('public.attachments') is null or to_regclass('public.tasks') is null or to_regclass('public.tickets') is null
     or to_regclass('public.task_comments') is null or to_regclass('public.ticket_comments') is null then
    raise exception 'Migration 226: attachments / tasks / tickets / task_comments / ticket_comments missing';
  end if;
end $$;

-- ── 1. Parent helper ──────────────────────────────────────────────────────────
create or replace function public.is_test_attachment_parent(p_entity_type text, p_entity_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    case p_entity_type
      when 'task'    then public.is_test_project((select t.project_id from public.tasks t where t.id = p_entity_id))
      when 'issue'   then public.is_test_project((select k.project_id from public.tickets k where k.id = p_entity_id))
      when 'project' then public.is_test_project(p_entity_id)
      -- OR, not coalesce: is_test_project(null) is false (not null), so a coalesce would stop at the task-comment branch.
      when 'comment' then
        public.is_test_project((select t.project_id from public.task_comments c join public.tasks t on t.id = c.task_id where c.id = p_entity_id))
        or public.is_test_project((select k.project_id from public.ticket_comments c join public.tickets k on k.id = c.ticket_id where c.id = p_entity_id))
      else false
    end, false)
$$;
revoke all on function public.is_test_attachment_parent(text, uuid) from public, anon;
grant execute on function public.is_test_attachment_parent(text, uuid) to authenticated, service_role;

-- ── 2. Storage path helper (used by the manual step 226b) ─────────────────────
create or replace function public.is_test_project_asset_path(p_name text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select (exists (select 1 from public.customers where is_test) or exists (select 1 from public.projects where is_test))
     and (
       -- CASE, not AND: a failed ::uuid cast inside the storage policy would break every read of the bucket.
       case when split_part(p_name, '/', 1) in ('tasks', 'issues', 'comments')
                 and split_part(p_name, '/', 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then public.is_test_attachment_parent(
                   case split_part(p_name, '/', 1) when 'tasks' then 'task' when 'issues' then 'issue' else 'comment' end,
                   split_part(p_name, '/', 2)::uuid)
            else false end
       or exists (select 1 from public.attachments a
                   where a.storage_path = p_name and a.entity_type in ('task', 'issue', 'comment', 'project')
                     and public.is_test_attachment_parent(a.entity_type, a.entity_id))
     )
$$;
revoke all on function public.is_test_project_asset_path(text) from public, anon;
grant execute on function public.is_test_project_asset_path(text) to authenticated, service_role;

-- ── 3. Index for the path lookup (225 creates it too) ─────────────────────────
create index if not exists attachments_storage_path_idx on public.attachments (storage_path);

-- ── 4. attachments ────────────────────────────────────────────────────────────
drop policy if exists attachments_test_parent_hidden on public.attachments;
create policy attachments_test_parent_hidden on public.attachments as restrictive for select to authenticated
  using (not is_test_attachment_parent(entity_type, entity_id) or get_my_is_test_user());

drop policy if exists attachments_test_parent_insert_guard on public.attachments;
create policy attachments_test_parent_insert_guard on public.attachments as restrictive for insert to authenticated
  with check (not is_test_attachment_parent(entity_type, entity_id) or get_my_is_test_user());

commit;
