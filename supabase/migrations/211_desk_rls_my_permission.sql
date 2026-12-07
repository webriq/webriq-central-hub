-- Migration 211: Desk inbox RLS on my_permission() (task 509c)
--
-- What it does
--  1. Seeds role_permissions for the five `desk.*` catalog keys (25 rows = catalog defaults: pm `all`, everyone else
--     `none`). SQL my_permission() answers 'none' for a missing row, so without the seed the policies below would
--     lock every non-admin out. Idempotent (on conflict do nothing); the history trigger is off for the seed.
--  2. `inbox`: replaces inbox_staff_all (FOR ALL, admin/super_admin/pm/developer, migrations 048/147) with
--       SELECT  desk.view_inbox
--       INSERT  desk.reply
--       UPDATE  desk.set_status, desk.delete_restore or desk.view_inbox, told apart per column by inbox_guard_update
--               (BEFORE UPDATE): deleted_at / deleted_by need desk.delete_restore; seen_at / seen_by / unread_count /
--               last_client_message_at need desk.view_inbox; every other column (status, resolved_at, priority, ...)
--               needs desk.set_status (accepted: the key's label says status, it covers all other ticket fields).
--               Bypass: current_user not authenticated/anon (service_role = adminClient, cron, SECURITY DEFINER).
--               The Desk routes write with adminClient after their own key check; this covers direct PostgREST.
--       DELETE  desk.delete_restore
--  3. `inbox_messages`: replaces inbox_messages_staff_all with
--       SELECT  desk.view_inbox
--       INSERT  by visibility: a `public` message (a reply to the customer) needs desk.reply, an `internal` one (a note)
--               needs desk.add_note. Either key alone no longer allows both.
--       UPDATE  reaches the row with desk.reply, desk.add_note or desk.delete_restore; inbox_messages_guard_update decides
--               per column: deleted_at / deleted_by need desk.delete_restore; ANY other changed column (body, visibility,
--               author columns, ...) needs the key matching the message's visibility (reply for public, add_note for
--               internal; a visibility change needs both the old and the new one). delete_restore alone can therefore
--               soft-delete or restore a message but never edit its body or visibility.
--       DELETE  desk.delete_restore
--  4. The client policies (inbox_client_read / inbox_client_insert, inbox_messages_client_read / client_insert) are NOT
--     touched: client isolation is a locked rule.
--  5. desk_rls_converted(): marker the app probes before Settings may widen the `desk.*` keys.
--
-- Deliberate change vs today (defaults): the DEVELOPER role loses its direct RLS read and write on inbox and
-- inbox_messages (inbox_staff_all let it, but every Desk page, route and the sidebar already refuse developers, and
-- the MCP `tickets:read` scope is pm-only). Everything else is identical for every role, client included.
-- Left alone on purpose: tickets / ticket_comments (the former `issues`, tickets.* keys), desk_agents / accounts /
-- contacts (import-only writes), the ticket-attachments bucket and attachments RLS (staff read incl. developer).
-- Because of those, desk.* keys may only be widened to `developer` (catalog ceiling).
--
-- Requires 196 (role_permissions, my_permission) and 186 / 185 / 190 (inbox + inbox_messages columns used by the guards).
-- Apply after 203 (no hard dependency). WRITTEN, NOT APPLIED. Before it is applied the app runs on the old RLS and
-- narrow-only settings.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists inbox_guard_update on public.inbox;
-- drop function if exists public.inbox_guard_update();
-- drop trigger if exists inbox_messages_guard_update on public.inbox_messages;
-- drop function if exists public.inbox_messages_guard_update();
-- drop policy if exists inbox_staff_read on public.inbox;
-- drop policy if exists inbox_staff_insert on public.inbox;
-- drop policy if exists inbox_staff_update on public.inbox;
-- drop policy if exists inbox_staff_delete on public.inbox;
-- drop policy if exists inbox_messages_staff_read on public.inbox_messages;
-- drop policy if exists inbox_messages_staff_insert on public.inbox_messages;
-- drop policy if exists inbox_messages_staff_update on public.inbox_messages;
-- drop policy if exists inbox_messages_staff_delete on public.inbox_messages;
-- create policy "inbox_staff_all" on public.inbox for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
-- create policy "inbox_messages_staff_all" on public.inbox_messages for all to authenticated
--   using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'))
--   with check (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
-- drop function if exists public.desk_rls_converted();
-- delete from public.role_permissions where action like 'desk.%';
-- then re-apply nothing: the catalog defaults apply again. Clearing the rows also drops any widened
-- cell, which the old RLS would reject. The history trigger logs the deletes; that is fine.
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.role_permissions') is null or to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 211 needs migration 196 (role_permissions, my_permission) applied first';
  end if;
  if to_regclass('public.inbox') is null or to_regclass('public.inbox_messages') is null then
    raise exception 'Migration 211: inbox / inbox_messages missing (migration 147)';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inbox' and column_name = 'deleted_at')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inbox' and column_name = 'seen_at')
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inbox_messages' and column_name = 'deleted_at') then
    raise exception 'Migration 211 needs migrations 185, 186 and 190 (inbox / inbox_messages soft delete and unread columns) applied first';
  end if;
end $$;

-- ── 1. Seed ───────────────────────────────────────────────────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'desk.view_inbox', 'all', null),
  ('developer', 'desk.view_inbox', 'none', null),
  ('marketing', 'desk.view_inbox', 'none', null),
  ('hr', 'desk.view_inbox', 'none', null),
  ('client', 'desk.view_inbox', 'none', null),
  ('pm', 'desk.reply', 'all', null),
  ('developer', 'desk.reply', 'none', null),
  ('marketing', 'desk.reply', 'none', null),
  ('hr', 'desk.reply', 'none', null),
  ('client', 'desk.reply', 'none', null),
  ('pm', 'desk.set_status', 'all', null),
  ('developer', 'desk.set_status', 'none', null),
  ('marketing', 'desk.set_status', 'none', null),
  ('hr', 'desk.set_status', 'none', null),
  ('client', 'desk.set_status', 'none', null),
  ('pm', 'desk.add_note', 'all', null),
  ('developer', 'desk.add_note', 'none', null),
  ('marketing', 'desk.add_note', 'none', null),
  ('hr', 'desk.add_note', 'none', null),
  ('client', 'desk.add_note', 'none', null),
  ('pm', 'desk.delete_restore', 'all', null),
  ('developer', 'desk.delete_restore', 'none', null),
  ('marketing', 'desk.delete_restore', 'none', null),
  ('hr', 'desk.delete_restore', 'none', null),
  ('client', 'desk.delete_restore', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action like 'desk.%') < 25 then
    raise exception 'Migration 211: desk.* seed rows missing';
  end if;
end $$;

-- ── 2. inbox ──────────────────────────────────────────────────────────────────
drop policy if exists "inbox_staff_all" on public.inbox;
drop policy if exists inbox_staff_read on public.inbox;
drop policy if exists inbox_staff_insert on public.inbox;
drop policy if exists inbox_staff_update on public.inbox;
drop policy if exists inbox_staff_delete on public.inbox;

create policy inbox_staff_read on public.inbox for select to authenticated
  using ((select my_permission('desk.view_inbox')) <> 'none');

create policy inbox_staff_insert on public.inbox for insert to authenticated
  with check ((select my_permission('desk.reply')) <> 'none');

-- Any key that can change a part of a thread reaches the row; inbox_guard_update decides per column.
create policy inbox_staff_update on public.inbox for update to authenticated
  using ((select my_permission('desk.set_status')) <> 'none' or (select my_permission('desk.delete_restore')) <> 'none' or (select my_permission('desk.view_inbox')) <> 'none')
  with check ((select my_permission('desk.set_status')) <> 'none' or (select my_permission('desk.delete_restore')) <> 'none' or (select my_permission('desk.view_inbox')) <> 'none');

create policy inbox_staff_delete on public.inbox for delete to authenticated
  using ((select my_permission('desk.delete_restore')) <> 'none');

create or replace function public.inbox_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_deny text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  k text;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Soft delete / restore columns.
  if (v_new -> 'deleted_at') is distinct from (v_old -> 'deleted_at') or (v_new -> 'deleted_by') is distinct from (v_old -> 'deleted_by') then
    if (select my_permission('desk.delete_restore')) = 'none' then
      v_deny := 'delete or restore Desk tickets';
    end if;
  end if;

  -- Read / unread bookkeeping.
  if v_deny is null then
    foreach k in array array['seen_at','seen_by','unread_count','last_client_message_at'] loop
      if (v_new -> k) is distinct from (v_old -> k) and (select my_permission('desk.view_inbox')) = 'none' then
        v_deny := 'view the Desk Inbox';
      end if;
    end loop;
  end if;

  -- Every other changed column (status, resolved_at, ...) is a ticket update.
  if v_deny is null
     and (v_new - 'updated_at' - 'deleted_at' - 'deleted_by' - 'seen_at' - 'seen_by' - 'unread_count' - 'last_client_message_at')
         is distinct from
         (v_old - 'updated_at' - 'deleted_at' - 'deleted_by' - 'seen_at' - 'seen_by' - 'unread_count' - 'last_client_message_at')
     and (select my_permission('desk.set_status')) = 'none' then
    v_deny := 'change Desk tickets';
  end if;

  if v_deny is not null then
    raise exception 'Your role is not permitted to %', v_deny using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists inbox_guard_update on public.inbox;
create trigger inbox_guard_update
  before update on public.inbox
  for each row execute function public.inbox_guard_update();

-- ── 3. inbox_messages ─────────────────────────────────────────────────────────
drop policy if exists "inbox_messages_staff_all" on public.inbox_messages;
drop policy if exists inbox_messages_staff_read on public.inbox_messages;
drop policy if exists inbox_messages_staff_insert on public.inbox_messages;
drop policy if exists inbox_messages_staff_update on public.inbox_messages;
drop policy if exists inbox_messages_staff_delete on public.inbox_messages;

create policy inbox_messages_staff_read on public.inbox_messages for select to authenticated
  using ((select my_permission('desk.view_inbox')) <> 'none');

-- A public message is a customer-facing reply (desk.reply); an internal one is a note (desk.add_note).
create policy inbox_messages_staff_insert on public.inbox_messages for insert to authenticated
  with check (
    case when visibility = 'internal' then (select my_permission('desk.add_note')) <> 'none'
         else (select my_permission('desk.reply')) <> 'none' end
  );

create policy inbox_messages_staff_update on public.inbox_messages for update to authenticated
  using ((select my_permission('desk.reply')) <> 'none' or (select my_permission('desk.add_note')) <> 'none' or (select my_permission('desk.delete_restore')) <> 'none')
  with check ((select my_permission('desk.reply')) <> 'none' or (select my_permission('desk.add_note')) <> 'none' or (select my_permission('desk.delete_restore')) <> 'none');

create policy inbox_messages_staff_delete on public.inbox_messages for delete to authenticated
  using ((select my_permission('desk.delete_restore')) <> 'none');

create or replace function public.inbox_messages_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_soft text[] := array['deleted_at', 'deleted_by', 'updated_at'];
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Soft delete / restore columns.
  if (v_new -> 'deleted_at') is distinct from (v_old -> 'deleted_at') or (v_new -> 'deleted_by') is distinct from (v_old -> 'deleted_by') then
    if (select my_permission('desk.delete_restore')) = 'none' then
      raise exception 'Your role is not permitted to delete or restore Desk messages' using errcode = '42501';
    end if;
  end if;

  -- Any other changed column (body, visibility, author columns, ...) is an edit: it needs the key of the message's
  -- visibility, the old and the new one when visibility changes. delete_restore never covers an edit.
  if (v_new - v_soft) is distinct from (v_old - v_soft) then
    if (old.visibility = 'internal' and (select my_permission('desk.add_note')) = 'none')
       or (old.visibility <> 'internal' and (select my_permission('desk.reply')) = 'none')
       or (new.visibility = 'internal' and (select my_permission('desk.add_note')) = 'none')
       or (new.visibility <> 'internal' and (select my_permission('desk.reply')) = 'none') then
      raise exception 'Your role is not permitted to edit this Desk message' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists inbox_messages_guard_update on public.inbox_messages;
create trigger inbox_messages_guard_update
  before update on public.inbox_messages
  for each row execute function public.inbox_messages_guard_update();

-- ── 5. Marker ─────────────────────────────────────────────────────────────────
create or replace function public.desk_rls_converted()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.desk_rls_converted() from public, anon;
grant execute on function public.desk_rls_converted() to authenticated, service_role;

commit;
