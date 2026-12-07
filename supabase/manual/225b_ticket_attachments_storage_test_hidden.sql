-- 225b (task 572) — MANUAL, REQUIRED companion of migration 225: hide test threads' files in the `ticket-attachments`
-- storage bucket from non-test users. Fail-loud: it raises (and changes nothing) unless it really created both policies.
--
-- Why manual: on hosted Supabase `storage.objects` is owned by `supabase_storage_admin`, and the migration role (postgres on the
-- pooler) is not a member of it (checked read-only 2026-12-07). The Supabase SQL editor can still manage policies on that table,
-- so there is deliberately NO membership pre-check here: 205b's pg_has_role guard refused postgres falsely (task 572 doc). If the
-- session really can't create the policy, the CREATE fails with "must be owner of table objects" and nothing is applied.
-- Without this step a non-test admin / super_admin / pm / developer can still read a test thread's files straight from
-- the bucket (migration 117's `ticket_attachments_staff_read`), although every table-level route is closed.
--
-- WHAT IT DOES: two RESTRICTIVE policies on storage.objects, `to authenticated`, scoped to bucket `ticket-attachments`
-- (every other bucket is untouched):
--   ticket_attachments_test_hidden        SELECT  bucket_id <> 'ticket-attachments'
--                                                 or not public.is_test_ticket_attachment_path(name) or public.get_my_is_test_user()
--   ticket_attachments_test_insert_guard  INSERT  the same check (no upload into a test message's folder by a non-test user)
-- is_test_ticket_attachment_path() (migration 225) matches both layouts: `<inbox_messages.id>/<file>` and a path registered
-- in `attachments` on a test thread's message (StackShift support uploads). An orphan path stays visible.
-- A restrictive SELECT also limits what update / delete through the Storage API can reach.
-- service_role bypasses RLS: server-side signing and uploads (adminClient) are unaffected.
--
-- STEPS
--  1. Apply migration 225 first (it creates public.is_test_ticket_attachment_path(text)).
--  2. Run THIS FILE in the Supabase SQL editor. If it fails with "must be owner of table objects", nothing was applied;
--     use the fallback:
--  3. FALLBACK: Dashboard → Storage → Policies → `objects` → New policy → "For full customization" (SQL), and paste the two
--     `create policy` statements from below (AS RESTRICTIVE, FOR SELECT / FOR INSERT, TO authenticated).
--  4. Verify: run `_docs/task/572-post-apply-check.sql`. It RAISES if a policy is missing or isn't restrictive/authenticated-only.
--
-- Idempotent. Needs migration 225 (and 181 for get_my_is_test_user).
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop policy if exists ticket_attachments_test_hidden on storage.objects;
-- drop policy if exists ticket_attachments_test_insert_guard on storage.objects;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('storage.objects') is null then
    raise exception '225b: storage.objects not found';
  end if;
  if to_regprocedure('public.is_test_ticket_attachment_path(text)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception '225b: apply migration 225 (public.is_test_ticket_attachment_path) and 181 first';
  end if;
end $$;

drop policy if exists ticket_attachments_test_hidden on storage.objects;
create policy ticket_attachments_test_hidden on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'ticket-attachments' or not public.is_test_ticket_attachment_path(name) or public.get_my_is_test_user());

drop policy if exists ticket_attachments_test_insert_guard on storage.objects;
create policy ticket_attachments_test_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'ticket-attachments' or not public.is_test_ticket_attachment_path(name) or public.get_my_is_test_user());

-- Fail-loud: both policies must exist, restrictive, for authenticated only.
do $$
begin
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE'
        and roles = '{authenticated}'
        and ((policyname = 'ticket_attachments_test_hidden' and cmd = 'SELECT')
          or (policyname = 'ticket_attachments_test_insert_guard' and cmd = 'INSERT'))) <> 2 then
    raise exception '225b: policies ticket_attachments_test_hidden / ticket_attachments_test_insert_guard were not created as expected';
  end if;
end $$;

commit;
