-- Migration 225: hide test threads' attachment rows from non-test users (task 572, follow-up of 571 / migration 215)
--
-- 215 hides inbox / inbox_messages of is_test customers. The `attachments` rows behind those messages (entity_type
-- 'inbox_message') stayed readable to every staff role through 048's attachments_staff_read, and the files in the
-- `ticket-attachments` bucket through 117's ticket_attachments_staff_read. The Hub's own routes already 404 (they look the
-- thread up with the session client first), so the gap is direct PostgREST / Storage access by id or path.
--
-- What it does
--  1. is_test_inbox_message(uuid): SECURITY DEFINER, "does this message belong to a test thread" (message -> 215's
--     is_test_inbox). A missing message is false: it stays visible (same rule as 215). DEFINER for the same reason as
--     is_test_inbox: a lookup under the caller's RLS would not find a hidden message and would call it "not test" (a leak).
--  2. is_test_ticket_attachment_path(text): SECURITY DEFINER, for the storage policy in the manual step 225b. True when
--       * the path's first segment is the uuid of a message in a test thread (email, inline images, Desk message sync and the
--         Zoho import write `<inbox_messages.id>/<file>`), or
--       * an attachments row with that storage_path and entity_type 'inbox_message' belongs to a test thread (the StackShift
--         support API writes `stackshift-support/<site>/<ticketRef>/<file>` and registers it on a message, task 447).
--     It returns false at once while no customer is is_test (production 2026-12-07: 0), so the bucket pays almost nothing.
--     An orphan path (no message, no row) is false: it stays visible.
--  3. attachments_storage_path_idx: the path lookup above (about 2.4k rows in production; no index on storage_path today).
--  4. attachments: two RESTRICTIVE policies to authenticated (same shape as 215):
--       attachments_test_inbox_hidden        SELECT  entity_type <> 'inbox_message' or not is_test_inbox_message(entity_id)
--                                                    or get_my_is_test_user()
--       attachments_test_inbox_insert_guard  INSERT  the same check (no blind insert onto a test message)
--     A restrictive SELECT also limits which rows UPDATE and DELETE can target. Other entity types (task, comment, issue,
--     project) are untouched: test-project attachments are task 573.
--  Test Users: restrictive policies only, no permissive *_test_user_all (as 215). A Test User keeps exactly their role's
--  current access (048's attachments role lists, 117's bucket role lists); 211's desk.* keys don't apply to attachments.
--  service_role (adminClient: pollers, importers, the StackShift support API) bypasses RLS and is unaffected.
--
-- The STORAGE half is a manual step: supabase/manual/225b_ticket_attachments_storage_test_hidden.sql (storage.objects is owned
-- by supabase_storage_admin; same reason as 205b). Verify both with _docs/task/572-post-apply-check.sql.
-- Requires 215 (is_test_inbox) and 181 (get_my_is_test_user, customers.is_test). Idempotent. WRITTEN, NOT APPLIED.
-- Production 2026-12-07: 0 is_test customers, so 0 rows change today.
--
-- ─── Rollback (verbatim; run 225b's rollback first if 225b was applied: its policy calls the path helper) ─────
-- drop policy if exists attachments_test_inbox_hidden on public.attachments;
-- drop policy if exists attachments_test_inbox_insert_guard on public.attachments;
-- drop index if exists public.attachments_storage_path_idx;
-- drop function if exists public.is_test_ticket_attachment_path(text);
-- drop function if exists public.is_test_inbox_message(uuid);
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.is_test_inbox(uuid)') is null then
    raise exception 'Migration 225 needs migration 215 (is_test_inbox) applied first';
  end if;
  if to_regprocedure('public.get_my_is_test_user()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'is_test') then
    raise exception 'Migration 225 needs migration 181 (customers.is_test, get_my_is_test_user) applied first';
  end if;
  if to_regclass('public.attachments') is null or to_regclass('public.inbox_messages') is null then
    raise exception 'Migration 225: attachments / inbox_messages missing';
  end if;
end $$;

-- ── 1. Message helper ─────────────────────────────────────────────────────────
create or replace function public.is_test_inbox_message(p_message_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select public.is_test_inbox(m.inbox_id) from public.inbox_messages m where m.id = p_message_id), false)
$$;
revoke all on function public.is_test_inbox_message(uuid) from public, anon;
grant execute on function public.is_test_inbox_message(uuid) to authenticated, service_role;

-- ── 2. Storage path helper (used by the manual step 225b) ─────────────────────
create or replace function public.is_test_ticket_attachment_path(p_name text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.customers where is_test)
     and (
       -- CASE, not AND: boolean evaluation order isn't guaranteed (an inlined SQL function's quals can be reordered), and a
       -- failed ::uuid cast inside the storage policy would break every read of the bucket.
       case when split_part(p_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then public.is_test_inbox_message(split_part(p_name, '/', 1)::uuid)
            else false end
       or exists (select 1 from public.attachments a
                   where a.storage_path = p_name and a.entity_type = 'inbox_message'
                     and public.is_test_inbox_message(a.entity_id))
     )
$$;
revoke all on function public.is_test_ticket_attachment_path(text) from public, anon;
grant execute on function public.is_test_ticket_attachment_path(text) to authenticated, service_role;

-- ── 3. Index for the path lookup ──────────────────────────────────────────────
create index if not exists attachments_storage_path_idx on public.attachments (storage_path);

-- ── 4. attachments ────────────────────────────────────────────────────────────
drop policy if exists attachments_test_inbox_hidden on public.attachments;
create policy attachments_test_inbox_hidden on public.attachments as restrictive for select to authenticated
  using (entity_type <> 'inbox_message' or not is_test_inbox_message(entity_id) or get_my_is_test_user());

drop policy if exists attachments_test_inbox_insert_guard on public.attachments;
create policy attachments_test_inbox_insert_guard on public.attachments as restrictive for insert to authenticated
  with check (entity_type <> 'inbox_message' or not is_test_inbox_message(entity_id) or get_my_is_test_user());

commit;
