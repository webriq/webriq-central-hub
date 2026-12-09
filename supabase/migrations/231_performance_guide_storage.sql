-- Migration 231: private storage bucket for the Team Performance guide screenshots (task 585)
--
-- What it does
--  1. Creates the PRIVATE bucket `performance-guide` (png / jpeg, 5 MB per file). The screenshots show real client names and tickets, so the
--     bucket is never public and the images are never committed to git.
--  2. ONE read policy on storage.objects: SELECT to authenticated, only for this bucket, only while my_permission('nav.team_performance') is not
--     'none' (migration 196: admin and super_admin always 'all', other roles by their role_permissions row). So the bucket follows the same
--     configurable key as the Team Performance pages (Settings can change it; no second role list). A role whose key is 'none' (developer,
--     marketing, client in production) and anon get nothing. The image route
--     (GET /api/performance/guide/image/[key]) mints a 60-second signed URL with the CALLER's session, so this policy is the second lock behind
--     the route's own guardPerformance() check; no adminClient is involved.
--  3. No insert / update / delete policy: nobody writes from a session. The screenshots are uploaded by scripts/585-upload-guide-screenshots.ts with the
--     service key, run by the operator only after the owner's yes.
-- Needs my_permission() (196) and the storage schema. Independent of every other pending migration. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop policy if exists "performance_guide_read" on storage.objects;
-- delete from storage.objects where bucket_id = 'performance-guide';
-- delete from storage.buckets where id = 'performance-guide';
-- ────────────────────────────────────────────────────────────────────────────
--
-- ─── Post-apply check (run in the SQL editor) ─────────────────────────────────
-- select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'performance-guide';   -- 1 row, public = false, 5242880
-- select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'performance_guide_read';   -- 1
-- select cmd, roles from pg_policies where policyname = 'performance_guide_read';   -- SELECT, {authenticated}
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 231 needs my_permission() (migration 196)';
  end if;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('performance-guide', 'performance-guide', false, 5242880, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "performance_guide_read" on storage.objects;
create policy "performance_guide_read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'performance-guide'
    and public.my_permission('nav.team_performance') <> 'none'
  );

commit;
