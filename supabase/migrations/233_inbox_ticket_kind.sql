-- Migration 233: ticket type tag on Desk Inbox tickets (task 594, Team Performance)
--
-- What it does
--  1. inbox.not_a_ticket_kind: null = a Request (counts as a ticket); otherwise one of spam, marketing, automated, misdirected, appreciation.
--     A tagged ticket is left out of SLA, On-time, the escalation run and the spot-check draw (application code, inbox-facts.ts and
--     escalation/run.ts). It stays in every Desk list with a pill. "Tagged" is `not_a_ticket_kind is not null`; there is no boolean column.
--  2. inbox.not_a_ticket_source ('manual' | 'ai'), not_a_ticket_by (who tagged it; null for the AI), not_a_ticket_at (when).
--  3. `inbox_ticket_kind_fields` (BEFORE UPDATE OF not_a_ticket_kind and its three siblings) keeps the group consistent for EVERY writer
--     (the Hub route, task 596's AI, a script, SQL):
--       * kind is null            -> source, by and at are cleared ("This is a ticket");
--       * kind is new or changed  -> at = now(); source defaults to 'manual' when the writer gave none;
--       * kind is unchanged       -> the old source, by and at are kept (a writer cannot rewrite who tagged it or when).
--  4. A partial index on the tagged rows serves the "Filtered" view.
--  No RLS change: 211's `inbox_guard_update` already makes every column it does not list need desk.set_status, which is the key the Hub
--  route checks (the route writes with adminClient, which the guard lets through). No status event is written: tagging is not a status change.
--  Code degrades on 42703 until this is applied (the Type control is disabled with a note; scoring behaves as before).
-- Needs 147 (inbox). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists inbox_ticket_kind_fields on public.inbox;
-- drop function if exists public.inbox_ticket_kind_fields();
-- drop index if exists public.inbox_not_a_ticket_idx;
-- alter table public.inbox drop column if exists not_a_ticket_at;
-- alter table public.inbox drop column if exists not_a_ticket_by;
-- alter table public.inbox drop column if exists not_a_ticket_source;
-- alter table public.inbox drop column if exists not_a_ticket_kind;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.inbox') is null then
    raise exception 'Migration 233 needs the inbox table (migration 147)';
  end if;
end $$;

-- ── 1. Columns ────────────────────────────────────────────────────────────────
alter table public.inbox add column if not exists not_a_ticket_kind text;
alter table public.inbox add column if not exists not_a_ticket_source text;
alter table public.inbox add column if not exists not_a_ticket_by uuid references auth.users(id) on delete set null;
alter table public.inbox add column if not exists not_a_ticket_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.inbox'::regclass and conname = 'inbox_not_a_ticket_kind_check') then
    alter table public.inbox add constraint inbox_not_a_ticket_kind_check
      check (not_a_ticket_kind is null or not_a_ticket_kind in ('spam', 'marketing', 'automated', 'misdirected', 'appreciation'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.inbox'::regclass and conname = 'inbox_not_a_ticket_source_check') then
    alter table public.inbox add constraint inbox_not_a_ticket_source_check
      check (not_a_ticket_source is null or not_a_ticket_source in ('manual', 'ai'));
  end if;
end $$;

-- ── 2. Keep the four columns consistent for every writer ──────────────────────
create or replace function public.inbox_ticket_kind_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.not_a_ticket_kind is null then
    new.not_a_ticket_source := null;
    new.not_a_ticket_by := null;
    new.not_a_ticket_at := null;
  elsif old.not_a_ticket_kind is distinct from new.not_a_ticket_kind then
    new.not_a_ticket_at := now();
    new.not_a_ticket_source := coalesce(new.not_a_ticket_source, 'manual');
  else
    new.not_a_ticket_source := old.not_a_ticket_source;
    new.not_a_ticket_by := old.not_a_ticket_by;
    new.not_a_ticket_at := old.not_a_ticket_at;
  end if;
  return new;
end;
$$;
revoke all on function public.inbox_ticket_kind_fields() from public, anon;
grant execute on function public.inbox_ticket_kind_fields() to authenticated, service_role;

drop trigger if exists inbox_ticket_kind_fields on public.inbox;
create trigger inbox_ticket_kind_fields
  before update of not_a_ticket_kind, not_a_ticket_source, not_a_ticket_by, not_a_ticket_at on public.inbox
  for each row
  execute function public.inbox_ticket_kind_fields();

-- ── 3. The "Filtered" view ────────────────────────────────────────────────────
create index if not exists inbox_not_a_ticket_idx on public.inbox (created_at desc) where not_a_ticket_kind is not null;

comment on column public.inbox.not_a_ticket_kind is 'Task 594 — null = Request (a ticket). spam | marketing | automated | misdirected | appreciation = not a ticket: left out of SLA, On-time, escalation and the spot-check draw.';
comment on column public.inbox.not_a_ticket_source is 'Task 594 — who decided: manual (staff) or ai (task 596 triage). Kept consistent by inbox_ticket_kind_fields.';

commit;
