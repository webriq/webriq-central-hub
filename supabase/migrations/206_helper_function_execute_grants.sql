-- Migration 206: revoke PUBLIC / anon EXECUTE on the SECURITY DEFINER RLS helpers (task 564)
--
-- get_my_role(), get_my_customer_id(), get_my_is_test_user(), is_test_project(uuid) and my_permission(text) are
-- SECURITY DEFINER with search_path=public and, in production (read-only check, 2026-12-05), executable by PUBLIC
-- and anon (Supabase's default privileges grant EXECUTE on every new function). The anon key can call them through
-- /rest/v1/rpc. Most return nothing useful without a session; is_test_project(uuid) leaks one bit (is a guessed
-- project id a test project). my_test_project_ids() (migration 187) and is_test_customer(text) (203 / 205) already
-- have the right grants; they are in the loop too so all seven end identical.
--
-- Safe because no policy, view, column default or CHECK constraint that anon can reach calls a helper: in production
-- no policy whose roles include public or anon mentions one (the 6 `public` policies are the cron job policies, the
-- onboarding-assets storage policies and user_avatars_public_read), and every migration policy that calls a helper has
-- `to authenticated` / `to service_role`. A policy evaluated for anon that called a revoked function would raise
-- "permission denied for function" instead of denying; there are none. authenticated and service_role keep EXECUTE.
-- Not touched (documented follow-ups in task 564): the 7 functions that call these helpers (can_access_note_folder,
-- can_see_wiki_draft, drive_file_level, drive_folder_level, drive_is_staff, wiki_page_draft_holders, wiki_save_page),
-- anon's full table grants on the RLS tables, and Supabase's default privileges for new functions.
--
-- A helper that doesn't exist yet (e.g. my_permission before 196) is skipped with a NOTICE, so apply order doesn't
-- matter. Idempotent. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim; restores production's state for the five original helpers) ───
-- grant execute on function public.get_my_role() to public, anon;
-- grant execute on function public.get_my_customer_id() to public, anon;
-- grant execute on function public.get_my_is_test_user() to public, anon;
-- grant execute on function public.is_test_project(uuid) to public, anon;
-- grant execute on function public.my_permission(text) to public, anon;
-- -- my_test_project_ids() and is_test_customer(text) were already revoked before 206: leave them.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
declare
  sig text;
begin
  foreach sig in array array[
    'public.get_my_role()',
    'public.get_my_customer_id()',
    'public.get_my_is_test_user()',
    'public.is_test_project(uuid)',
    'public.my_permission(text)',
    'public.my_test_project_ids()',
    'public.is_test_customer(text)'
  ] loop
    if to_regprocedure(sig) is null then
      raise notice 'Migration 206: % does not exist yet, skipped', sig;
      continue;
    end if;
    execute format('revoke all on function %s from public, anon', sig);
    execute format('grant execute on function %s to authenticated, service_role', sig);
  end loop;
end $$;

commit;
