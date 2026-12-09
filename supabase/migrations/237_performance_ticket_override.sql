-- Migration 237: per-ticket "count as Met" override for the December 2026 trial (task 601)
--
-- (Numbered 237: 236 is already 236_hr_2027_readiness.sql.)
--
-- What it does
--  1. `performance_ticket_override(inbox_id, quarter, reason, set_by, set_at)`, primary key inbox_id. One row = an admin counted that Desk ticket
--     as Met in SLA and on time in On-time for the scored period `quarter`. For now only '2026-12-trial' (a CHECK that a later decision can
--     extend). The reason is required (at least 10 characters after trimming). Real timestamps, status, Desk and escalation are untouched; the
--     Hub reads the table only for the scored period, and never for a ticket tagged not-a-ticket (task 594).
--  2. `performance_ticket_override_log`: append-only history of every set, change and clear (the table keeps only the current row), filled by
--     the trigger `performance_ticket_override_log_row` (AFTER INSERT, UPDATE or DELETE). The Exceptions page lists the overrides from the table
--     and their reasons.
--  3. RLS, `to authenticated`, through get_my_role(): SELECT admin, super_admin and pm; INSERT, UPDATE, DELETE admin and super_admin;
--     developer, hr, marketing and client get nothing (Team Performance is management-only). The log is readable by the same roles and written
--     only by the trigger (SECURITY DEFINER with the revoke/grant pair). The Hub route writes with the caller's session, so these policies ARE
--     the enforcement, with the route's own role check in front.
--  Code degrades until this is applied (a missing table means no overrides).
-- Needs inbox, profiles and get_my_role() (026). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists performance_ticket_override_log_row on public.performance_ticket_override;
-- drop function if exists public.performance_ticket_override_log_row();
-- drop table if exists public.performance_ticket_override_log;
-- drop table if exists public.performance_ticket_override;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.inbox') is null then
    raise exception 'Migration 237 needs the inbox table';
  end if;
  if to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 237 needs get_my_role() (migration 026)';
  end if;
end $$;

-- ── 1. The overrides ──────────────────────────────────────────────────────────
create table if not exists public.performance_ticket_override (
  inbox_id uuid primary key references public.inbox(id) on delete cascade,
  quarter text not null check (quarter = '2026-12-trial'),
  reason text not null check (char_length(btrim(reason)) >= 10),
  set_by uuid references auth.users(id) on delete set null,
  set_at timestamptz not null default now()
);

-- ── 2. The history ────────────────────────────────────────────────────────────
create table if not exists public.performance_ticket_override_log (
  id bigint generated always as identity primary key,
  inbox_id uuid not null,
  quarter text not null,
  action text not null check (action in ('set', 'clear')),
  reason text,
  by_user uuid,
  at timestamptz not null default now()
);
create index if not exists performance_ticket_override_log_inbox_idx on public.performance_ticket_override_log (inbox_id, at desc);

create or replace function public.performance_ticket_override_log_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- a clear: whoever is signed in (the row's own set_by when a service job deletes it, or when the ticket itself is deleted)
    insert into public.performance_ticket_override_log (inbox_id, quarter, action, reason, by_user, at)
    values (old.inbox_id, old.quarter, 'clear', old.reason, coalesce(auth.uid(), old.set_by), now());
    return old;
  end if;
  insert into public.performance_ticket_override_log (inbox_id, quarter, action, reason, by_user, at)
  values (new.inbox_id, new.quarter, 'set', new.reason, new.set_by, new.set_at);
  return new;
end;
$$;
revoke all on function public.performance_ticket_override_log_row() from public, anon;
grant execute on function public.performance_ticket_override_log_row() to authenticated, service_role;

drop trigger if exists performance_ticket_override_log_row on public.performance_ticket_override;
create trigger performance_ticket_override_log_row
  after insert or update or delete on public.performance_ticket_override
  for each row
  execute function public.performance_ticket_override_log_row();

-- ── 3. RLS ────────────────────────────────────────────────────────────────────
alter table public.performance_ticket_override enable row level security;
alter table public.performance_ticket_override_log enable row level security;
revoke all on table public.performance_ticket_override from anon;
revoke all on table public.performance_ticket_override_log from anon;
revoke insert, update, delete on table public.performance_ticket_override_log from authenticated;

drop policy if exists performance_ticket_override_read on public.performance_ticket_override;
create policy performance_ticket_override_read on public.performance_ticket_override for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm'));
drop policy if exists performance_ticket_override_insert on public.performance_ticket_override;
create policy performance_ticket_override_insert on public.performance_ticket_override for insert to authenticated
  with check (get_my_role() in ('admin', 'super_admin'));
drop policy if exists performance_ticket_override_update on public.performance_ticket_override;
create policy performance_ticket_override_update on public.performance_ticket_override for update to authenticated
  using (get_my_role() in ('admin', 'super_admin')) with check (get_my_role() in ('admin', 'super_admin'));
drop policy if exists performance_ticket_override_delete on public.performance_ticket_override;
create policy performance_ticket_override_delete on public.performance_ticket_override for delete to authenticated
  using (get_my_role() in ('admin', 'super_admin'));

drop policy if exists performance_ticket_override_log_read on public.performance_ticket_override_log;
create policy performance_ticket_override_log_read on public.performance_ticket_override_log for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm'));

commit;
