-- Migration 207: close the onboarding-assets bucket to direct Storage API writes and listing (task 566)
--
-- Migration 005 gave the public `onboarding-assets` bucket three storage.objects policies, all `to public` with only
-- `bucket_id = 'onboarding-assets'` as the check:
--   "Public read access for onboarding assets"    SELECT  -> anyone with the anon key can LIST every file
--   "Authenticated insert to onboarding assets"   INSERT  -> anyone with the anon key can upload (200 MB limit)
--   "Authenticated delete from onboarding assets" DELETE  -> anyone with the anon key can delete any file
-- (005's comments say "authenticated", but the policies were created for PUBLIC.) Confirmed in production
-- 2026-12-05: an anon-key LIST returns the bucket's files.
--
-- Why dropping all three breaks nothing:
--   * Uploads: the only writer is POST /api/upload, which uses adminClient (service_role bypasses RLS).
--   * Reads: files are shown through getPublicUrl() links (/storage/v1/object/public/...). A public bucket serves
--     those without checking storage.objects RLS, so the links keep working.
--   * No browser or session code lists, uploads to or deletes from this bucket (grep 2026-12-05: the bucket name
--     appears only in src/app/api/upload/route.ts; no storage.from(<variable>) caller passes it).
-- After this, anon/authenticated get default-deny on this bucket's objects through the Storage API; service_role and
-- public links are unchanged. The bucket stays public (making it private would break the stored public URLs).
--
-- storage.objects ownership: on hosted Supabase it is owned by supabase_storage_admin. The SQL editor's `postgres`
-- can still manage its policies (migrations 199 and 205b did), so no owner-membership guard here: if the role really
-- can't, the statement errors and the transaction rolls back with nothing changed.
--
-- Idempotent. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim; restores migration 005's policies) ──────────────────────
-- create policy "Public read access for onboarding assets" on storage.objects for select using (bucket_id = 'onboarding-assets');
-- create policy "Authenticated insert to onboarding assets" on storage.objects for insert with check (bucket_id = 'onboarding-assets');
-- create policy "Authenticated delete from onboarding assets" on storage.objects for delete using (bucket_id = 'onboarding-assets');
-- ─────────────────────────────────────────────────────────────────────────────────

begin;

drop policy if exists "Public read access for onboarding assets" on storage.objects;
drop policy if exists "Authenticated insert to onboarding assets" on storage.objects;
drop policy if exists "Authenticated delete from onboarding assets" on storage.objects;

do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
               and (coalesce(qual, '') || coalesce(with_check, '')) like '%onboarding-assets%') then
    raise exception '207: a storage.objects policy still mentions onboarding-assets';
  end if;
end $$;

commit;
