-- Migration 218: sla_policies + first_response_at stamped from Hub replies (task 513, Team Performance)
--
-- What it does
--  1. `sla_policies`: the SLA target per severity (= inbox.priority, D11), seeded with the D3 targets in the R1 working window
--     (07:00-19:00 Mon-Fri, Asia/Manila; weekends and hr holidays excluded by the consumer, task 519). Hour targets are stored in
--     window minutes, day targets in business days ("same time N business days later", R1). RLS: staff read, admin/super_admin write.
--       critical  response 60 window_minutes      resolution 240 window_minutes
--       high      response 240 window_minutes     resolution 1 business_day
--       normal    response 1 business_day         resolution 3 business_days
--       low       response 1 business_day         resolution 5 business_days
--     Seeded with `on conflict do nothing`, so an admin's later edit survives a re-run.
--  2. `inbox_messages_stamp_first_response` (AFTER INSERT on inbox_messages): the first PUBLIC STAFF message stamps
--     inbox.first_response_at with the message's created_at (D13). Internal notes, client / system / llm_draft messages never stamp.
--     Two exclusions are in the trigger's WHEN, each on its own line:
--       * Zoho Desk-sourced rows (source_meta ? 'zohoSource': the Desk message sync and the importers). Zoho values are never used (D13).
--       * the mailbox Sent-folder ingest (source_meta.source = 'zoho-mail-sent') IS COUNTED (decided by Allen 2026-12-07): a reply sent
--         from the shared mailbox is a real first response (30 of the last 91 staff public replies on 2026-12-07). This changes D13's
--         wording ("in the Hub Desk"); to stop counting it, un-comment the one `zoho-mail-sent` line in the WHEN below.
--     Anti-gaming: the stamp time is the message's created_at only when the insert has no user session (auth.uid() is null: adminClient
--     routes, the email poll, the ingest); a staff session (who can insert any created_at under the desk.reply policy) counts at now().
--     It is also never earlier than inbox.created_at (an ingest can't put a response before the ticket existed).
--     The function is SECURITY DEFINER (same as 186's unread counter): migration 211's inbox_guard_update treats first_response_at as a
--     ticket column (needs desk.set_status) and the inbox UPDATE policy needs a desk key, so a staff member who may reply but not change
--     status would otherwise be refused. Run as the owner, current_user is neither authenticated nor anon, so the guard and RLS pass.
--  2b. Stamp hardening (QA 9a/9d):
--       * a client session could INSERT an inbox_messages row with author_type = 'staff' (inbox_messages_client_insert had no author_type
--         check): it would stamp first_response_at and display as staff. The policy is recreated with `author_type = 'client'` and
--         `author_id` pinned to the caller (it was settable to any auth user, e.g. a staff member); nothing else changes. The old
--         definition is in the rollback. (No code path inserts into inbox_messages with a client session: every writer uses adminClient.)
--       * defense in depth: the stamp returns without stamping when there is a user session whose role is client (or unknown).
--       * flipping a staff message from internal to public by UPDATE stamps too (AFTER UPDATE OF visibility, same function); for an
--         UPDATE the time is always now(), never the message's old created_at, so a flip cannot backdate. The same two WHEN lines
--         (Zoho Desk exclusion, the commented zoho-mail-sent line) are repeated on that trigger: to stop counting the Sent-folder
--         ingest, un-comment BOTH.
--  3. `inbox_keep_first_response` (BEFORE UPDATE on inbox, fires on any change of first_response_at):
--       * a direct session write (current_user authenticated / anon) is DISCARDED silently (new := old), so PMs and admins can't edit
--         their own SLA input and a PATCH carrying the field still saves its other columns. 211's inbox_guard_update still refuses
--         the column without desk.set_status first (it fires before this one: g < k); with the key the write is then discarded here.
--       * the SECURITY DEFINER stamp (runs as the owner) and service_role (adminClient, poll, ingest) are trusted: `least(old, new)`
--         is kept, so a null or a LATER value never replaces it and an EARLIER value wins (also the first set from null).
--     Name order: inbox_guard_update < inbox_keep_first_response < trg_generate_ticket_id.
--       * the same function also runs BEFORE INSERT (`inbox_clear_first_response_insert`): a direct session insert of a thread (a PM
--         with desk.reply) gets first_response_at = null; trusted inserts (service_role, no session) keep theirs. Future created_at
--         from service_role is left alone (trusted writer).
--
-- Nothing else changes: no backfill (pre-2027 values stay as they are), `inbox.priority`, `tickets.severity` and `tasks.priority` untouched,
-- sla_due_at not computed here. Order: the code change that stops the Desk poll and import writing first_response_at ships BEFORE this
-- migration, so the poll never writes a Zoho value into a row this guard would then lock. Applies on any chain with `inbox` and
-- `inbox_messages`; independent of 215 (inbox test-data) and 217 (status events).
-- WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists inbox_messages_stamp_first_response on public.inbox_messages;
-- drop trigger if exists inbox_messages_stamp_first_response_visibility on public.inbox_messages;
-- drop policy if exists inbox_messages_client_insert on public.inbox_messages;
-- create policy inbox_messages_client_insert on public.inbox_messages for insert to authenticated with check (get_my_role() = 'client' and visibility = 'public' and inbox_id in (select id from public.inbox where customer_id = get_my_customer_id()));
-- drop trigger if exists inbox_clear_first_response_insert on public.inbox;
-- drop function if exists public.inbox_stamp_first_response();
-- drop trigger if exists inbox_keep_first_response on public.inbox;
-- drop function if exists public.inbox_keep_first_response();
-- drop table if exists public.sla_policies;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.inbox') is null or to_regclass('public.inbox_messages') is null then
    raise exception 'Migration 218 needs the inbox and inbox_messages tables (migration 147)';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inbox' and column_name = 'first_response_at') then
    raise exception 'Migration 218 needs inbox.first_response_at (migration 025)';
  end if;
  if to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 218 needs get_my_role() (migration 026)';
  end if;
end $$;

-- ── 1. sla_policies ───────────────────────────────────────────────────────────
create table if not exists public.sla_policies (
  severity text primary key check (severity in ('low', 'normal', 'high', 'critical')),
  response_value int not null check (response_value > 0),
  response_unit text not null check (response_unit in ('window_minutes', 'business_days')),
  resolution_value int not null check (resolution_value > 0),
  resolution_unit text not null check (resolution_unit in ('window_minutes', 'business_days')),
  window_start time not null default '07:00',
  window_end time not null default '19:00',
  timezone text not null default 'Asia/Manila',
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);

alter table public.sla_policies enable row level security;
revoke all on table public.sla_policies from anon;

drop policy if exists sla_policies_staff_read on public.sla_policies;
create policy sla_policies_staff_read on public.sla_policies for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));

drop policy if exists sla_policies_admin_write on public.sla_policies;
create policy sla_policies_admin_write on public.sla_policies for all to authenticated
  using (get_my_role() in ('admin', 'super_admin'))
  with check (get_my_role() in ('admin', 'super_admin'));

insert into public.sla_policies (severity, response_value, response_unit, resolution_value, resolution_unit) values
  ('critical', 60, 'window_minutes', 240, 'window_minutes'),
  ('high', 240, 'window_minutes', 1, 'business_days'),
  ('normal', 1, 'business_days', 3, 'business_days'),
  ('low', 1, 'business_days', 5, 'business_days')
on conflict (severity) do nothing;

-- ── 2. Stamp first_response_at from the first public staff message ────────────
create or replace function public.inbox_stamp_first_response()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_at timestamptz;
begin
  -- defense in depth (QA 9d): a client session never produces a first response, whatever it managed to insert
  if auth.uid() is not null and coalesce(get_my_role(), 'client') = 'client' then
    return null;
  end if;
  -- A staff session (PostgREST, desk.reply RLS) may insert any created_at, so it is not trusted: its message counts at now().
  -- Only a call without a user session (adminClient routes, the mail poll and the Sent-folder ingest) keeps its own created_at.
  -- An UPDATE (internal -> public flip) always counts at now(): a flip can't backdate.
  v_at := case when tg_op = 'UPDATE' then now()
               when auth.uid() is null then new.created_at
               else now() end;
  -- never before the ticket existed
  update inbox
     set first_response_at = greatest(v_at, created_at)
   where id = new.inbox_id
     and (first_response_at is null or first_response_at > greatest(v_at, created_at));
  return null;
end;
$$;
revoke all on function public.inbox_stamp_first_response() from public, anon;
grant execute on function public.inbox_stamp_first_response() to authenticated, service_role;

drop trigger if exists inbox_messages_stamp_first_response on public.inbox_messages;
create trigger inbox_messages_stamp_first_response
  after insert on public.inbox_messages
  for each row
  when (
    new.author_type = 'staff' and new.visibility = 'public'
    -- Zoho Desk-sourced rows (message sync, importers) never count (D13)
    and not coalesce(new.source_meta ? 'zohoSource', false)
    -- the mailbox Sent-folder ingest counts; to stop counting it, un-comment the next line:
    -- and coalesce(new.source_meta ->> 'source', '') <> 'zoho-mail-sent'
  )
  execute function public.inbox_stamp_first_response();

drop trigger if exists inbox_messages_stamp_first_response_visibility on public.inbox_messages;
create trigger inbox_messages_stamp_first_response_visibility
  after update of visibility on public.inbox_messages
  for each row
  when (
    old.visibility is distinct from 'public' and new.visibility = 'public'
    and new.author_type = 'staff'
    -- Zoho Desk-sourced rows (message sync, importers) never count (D13)
    and not coalesce(new.source_meta ? 'zohoSource', false)
    -- the mailbox Sent-folder ingest counts; to stop counting it, un-comment the next line (and the one in the insert trigger above):
    -- and coalesce(new.source_meta ->> 'source', '') <> 'zoho-mail-sent'
  )
  execute function public.inbox_stamp_first_response();

-- QA 9d: a client could insert author_type = 'staff' (and any author_id) on its own thread. Same conditions as before, plus the two.
drop policy if exists inbox_messages_client_insert on public.inbox_messages;
create policy inbox_messages_client_insert on public.inbox_messages for insert to authenticated
  with check (
    get_my_role() = 'client'
    and visibility = 'public'
    and author_type = 'client'
    and (author_id is null or author_id = auth.uid())
    and inbox_id in (select id from public.inbox where customer_id = get_my_customer_id())
  );

-- ── 3. Keep the earliest first_response_at ────────────────────────────────────
create or replace function public.inbox_keep_first_response()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- a direct session insert of a thread can't carry a first response; trusted inserts (service_role, no session) keep theirs
    if current_user in ('authenticated', 'anon') then
      new.first_response_at := null;
    end if;
    return new;
  end if;
  -- A direct session write (authenticated / anon) never changes it: the change is discarded silently, so a PATCH that carries the
  -- field still saves its other columns. PMs and admins are on the scored team and must not edit their own SLA input.
  -- The stamp trigger runs as the function owner and service_role is not a session role, so both pass.
  if current_user in ('authenticated', 'anon') then
    new.first_response_at := old.first_response_at;
    return new;
  end if;
  -- trusted writers: least() ignores nulls, so a null or a later value keeps the old one, an earlier value wins (and a first set works).
  new.first_response_at := least(old.first_response_at, new.first_response_at);
  return new;
end;
$$;
revoke all on function public.inbox_keep_first_response() from public, anon;
grant execute on function public.inbox_keep_first_response() to authenticated, service_role;

drop trigger if exists inbox_keep_first_response on public.inbox;
create trigger inbox_keep_first_response
  before update on public.inbox
  for each row
  when (new.first_response_at is distinct from old.first_response_at)
  execute function public.inbox_keep_first_response();

drop trigger if exists inbox_clear_first_response_insert on public.inbox;
create trigger inbox_clear_first_response_insert
  before insert on public.inbox
  for each row
  when (new.first_response_at is not null)
  execute function public.inbox_keep_first_response();

commit;
