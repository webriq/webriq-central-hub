-- Migration 215: hide test customers' Desk threads and messages from non-test users (task 571)
--
-- Migration 181 hides is_test customers/projects (and their tasks/tickets) from everyone but Test Users; 203/205 did the same for
-- customer_products and customer_assets. `inbox` and `inbox_messages` (the Desk) never got it: a thread matched to an is_test
-- customer was readable by every role that holds desk.view_inbox (migration 211), admins included.
--
-- What it does
--  1. is_test_inbox(uuid): SECURITY DEFINER lookup "does this thread belong to an is_test customer". inbox_messages has no
--     customer column, and an inline `select ... from inbox` inside its policy would run under the CALLER's RLS: the inbox
--     restrictive policy below hides a test thread from exactly the users it must hide the messages from, the subquery would
--     return no row, and the message would count as "not test" and LEAK. The helper bypasses RLS (same reason as is_test_customer
--     in 203/205). A missing thread, or one with no customer_id (an unmatched email), is false: it stays visible.
--     Grants follow the task 564 rule: revoke from public, anon; execute for authenticated, service_role.
--  2. inbox: RESTRICTIVE SELECT and RESTRICTIVE INSERT, to authenticated:
--       inbox_test_hidden         customer_id is null or not is_test_customer(customer_id) or get_my_is_test_user()
--       inbox_test_insert_guard   the same check, so a non-test user can't blind-insert a thread for a test customer
--     A restrictive SELECT policy also limits the rows UPDATE and DELETE can target (as in 181), so non-test users can't change
--     a thread they can't see.
--  3. inbox_messages: inbox_messages_test_hidden / inbox_messages_test_insert_guard, same shape, via is_test_inbox(inbox_id).
--
-- Deliberately NOT added: a permissive *_test_user_all policy (181 / 205 have one). Test Users already pass the restrictive
-- policy and keep exactly the access 211's my_permission() policies give their role (admin / super_admin: all; pm: desk.* keys;
-- developer and others: none). A permissive policy would let a Test User of ANY role read, insert and delete test threads
-- without the desk.* keys, bypassing 211. 211's policies, its guard triggers (inbox_guard_update, inbox_messages_guard_update)
-- and the client policies (inbox_client_*, inbox_messages_client_*) are untouched; restrictive policies AND with them.
--
-- Defaults change only for: non-test users (admin, super_admin and pm included) lose every thread and message of an is_test
-- customer: list, counts, unread badge, MCP list_tickets, ops-chat get_tickets, Realtime, direct reads, and UPDATE / DELETE /
-- INSERT on them. A CLIENT of a test customer is hidden too, unless that profile is a Test User (same as customers in 181).
-- Unchanged: every real customer's threads, threads with no customer_id, Test Users, the service role (pollers, webhooks,
-- adminClient routes) and every other policy. Production 2026-12-07: 0 is_test customers, so 0 threads change today.
--
-- Not covered here (follow-up task): the `ticket-attachments` storage bucket and the attachments RLS still let staff read a
-- test thread's files by path. The Desk write routes that look a thread up by id with adminClient (reply, notes, status, ...)
-- still act on a test thread whose id is known; the id is not discoverable once the listings are hidden.
--
-- Requires 196 (my_permission), 181 (customers.is_test, get_my_is_test_user) and 203/205 (is_test_customer). Idempotent.
-- WRITTEN, NOT APPLIED. Independent of 211's apply state (it only adds restrictive policies).
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop policy if exists inbox_test_hidden on public.inbox;
-- drop policy if exists inbox_test_insert_guard on public.inbox;
-- drop policy if exists inbox_messages_test_hidden on public.inbox_messages;
-- drop policy if exists inbox_messages_test_insert_guard on public.inbox_messages;
-- drop function if exists public.is_test_inbox(uuid);
-- -- keep is_test_customer(): 203 / 205 policies use it.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 215 needs migration 196 (my_permission) applied first';
  end if;
  if to_regprocedure('public.is_test_customer(text)') is null then
    raise exception 'Migration 215 needs migration 203 or 205 (is_test_customer) applied first';
  end if;
  if to_regprocedure('public.get_my_is_test_user()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'is_test') then
    raise exception 'Migration 215 needs migration 181 (customers.is_test, get_my_is_test_user) applied first';
  end if;
  if to_regclass('public.inbox') is null or to_regclass('public.inbox_messages') is null then
    raise exception 'Migration 215: inbox / inbox_messages missing (migration 147)';
  end if;
end $$;

-- ── 1. Helper ─────────────────────────────────────────────────────────────────
create or replace function public.is_test_inbox(p_inbox_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(
    (select c.is_test from public.inbox i join public.customers c on c.customer_id = i.customer_id where i.id = p_inbox_id),
    false)
$$;
revoke all on function public.is_test_inbox(uuid) from public, anon;
grant execute on function public.is_test_inbox(uuid) to authenticated, service_role;

-- ── 2. inbox ──────────────────────────────────────────────────────────────────
drop policy if exists inbox_test_hidden on public.inbox;
create policy inbox_test_hidden on public.inbox as restrictive for select to authenticated
  using (customer_id is null or not is_test_customer(customer_id) or get_my_is_test_user());

drop policy if exists inbox_test_insert_guard on public.inbox;
create policy inbox_test_insert_guard on public.inbox as restrictive for insert to authenticated
  with check (customer_id is null or not is_test_customer(customer_id) or get_my_is_test_user());

-- ── 3. inbox_messages ─────────────────────────────────────────────────────────
drop policy if exists inbox_messages_test_hidden on public.inbox_messages;
create policy inbox_messages_test_hidden on public.inbox_messages as restrictive for select to authenticated
  using (not is_test_inbox(inbox_id) or get_my_is_test_user());

drop policy if exists inbox_messages_test_insert_guard on public.inbox_messages;
create policy inbox_messages_test_insert_guard on public.inbox_messages as restrictive for insert to authenticated
  with check (not is_test_inbox(inbox_id) or get_my_is_test_user());

commit;
