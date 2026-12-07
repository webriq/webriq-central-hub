-- Migration 220: a reason for "On hold" on Desk Inbox tickets (task 533, Team Performance D12)
--
-- What it does
--  1. inbox.hold_reason ('waiting_on_client' | 'third_party' | 'internal_blocker'), inbox.hold_note, inbox.hold_since (when the current
--     reason started: the "SLA paused since" line without a history query). Only 'waiting_on_client' pauses the SLA clock (task 519
--     reads status_events). No constraint ties the reason to the status: a writer that sets on_hold without a reason (a poll, a script)
--     simply never pauses the clock.
--  2. `inbox_hold_fields` (BEFORE UPDATE): keeps the three columns consistent for EVERY writer, not only the Hub status route.
--       * status is not on_hold  -> hold_reason, hold_note and hold_since are cleared (so the email poll reopening a ticket with
--         status 'open' can't leave a stale reason that keeps the SLA paused);
--       * on_hold without a reason -> hold_since is null (no pause);
--       * on_hold with a reason that is new (status just became on_hold, or the reason changed) -> hold_since = now();
--         the same reason keeps the old hold_since. A writer cannot set hold_since itself (the old value is restored).
--     Name order of the BEFORE UPDATE triggers: inbox_guard_update (211) < inbox_hold_fields < inbox_keep_first_response (218)
--     < trg_generate_ticket_id, so 211's guard judges the caller's real write first.
--  3. `inbox_hold_reason_event` (AFTER UPDATE OF hold_reason, only while the ticket stays on hold and the reason changes): writes one
--     status_events row on_hold -> on_hold with the new reason and note, by reusing 511's log_status_event('inbox'). 511's own trigger
--     fires only when status changes, so the two never both fire for one update (status changing means old.status was not on_hold).
--     A note-only edit with the same reason writes no event.
--  211's inbox_guard_update treats the three columns as ticket columns: a session write needs desk.set_status (the key the Hub status
--  route checks with deskCan; the route writes with adminClient, which the guard lets through). 215's restrictive policies are unaffected.
--  Apply this BEFORE deploying the route and UI change that send the hold object (an unapplied migration makes the status route fall
--  back to saving the status alone, and the hold does not pause the clock).
-- Needs 217 (log_status_event / status_events). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists inbox_hold_reason_event on public.inbox;
-- drop trigger if exists inbox_hold_fields on public.inbox;
-- drop function if exists public.inbox_hold_fields();
-- alter table public.inbox drop column if exists hold_since;
-- alter table public.inbox drop column if exists hold_note;
-- alter table public.inbox drop column if exists hold_reason;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.inbox') is null then
    raise exception 'Migration 220 needs the inbox table (migration 147)';
  end if;
  if to_regclass('public.status_events') is null or to_regprocedure('public.log_status_event()') is null then
    raise exception 'Migration 220 needs migration 217 (status_events / log_status_event)';
  end if;
end $$;

-- ── 1. Columns ────────────────────────────────────────────────────────────────
alter table public.inbox add column if not exists hold_reason text;
alter table public.inbox add column if not exists hold_note text;
alter table public.inbox add column if not exists hold_since timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.inbox'::regclass and conname = 'inbox_hold_reason_check') then
    alter table public.inbox add constraint inbox_hold_reason_check
      check (hold_reason is null or hold_reason in ('waiting_on_client', 'third_party', 'internal_blocker'));
  end if;
end $$;

-- ── 2. Keep the three columns consistent for every writer ─────────────────────
create or replace function public.inbox_hold_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status is distinct from 'on_hold' then
    new.hold_reason := null;
    new.hold_note := null;
    new.hold_since := null;
  elsif new.hold_reason is null then
    new.hold_since := null;
  elsif old.status is distinct from 'on_hold' or old.hold_reason is distinct from new.hold_reason then
    new.hold_since := now();
  else
    new.hold_since := old.hold_since;
  end if;
  return new;
end;
$$;
revoke all on function public.inbox_hold_fields() from public, anon;
grant execute on function public.inbox_hold_fields() to authenticated, service_role;

drop trigger if exists inbox_hold_fields on public.inbox;
create trigger inbox_hold_fields
  before update on public.inbox
  for each row
  when (new.status is distinct from old.status
        or new.hold_reason is distinct from old.hold_reason
        or new.hold_note is distinct from old.hold_note
        or new.hold_since is distinct from old.hold_since)
  execute function public.inbox_hold_fields();

-- ── 3. A reason change while the ticket stays on hold is a history row too ────
drop trigger if exists inbox_hold_reason_event on public.inbox;
create trigger inbox_hold_reason_event
  after update of hold_reason on public.inbox
  for each row
  when (old.status = 'on_hold' and new.status = 'on_hold' and old.hold_reason is distinct from new.hold_reason)
  execute function public.log_status_event('inbox');

commit;
