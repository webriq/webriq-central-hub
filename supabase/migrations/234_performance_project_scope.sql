-- Migration 234: which projects count in Team Performance each quarter (task 597)
--
-- What it does
--  1. `performance_project_scope(quarter, project_id, counts, set_by, set_at, reason)`, primary key (quarter, project_id). `quarter` is a scored
--     period key: 'YYYY-Qn' or '2026-12-trial'. A quarter HAS A LIST when it has at least one row; with no rows everything counts (today's
--     behaviour). With a list a project counts only when its row has counts = true, so a project with no row (for example one created
--     mid-quarter) counts from the next quarter on. Admins write the list; the lock (changes after a quarter starts go to the next quarter, or
--     need a reason) is enforced by the Hub route, not here.
--  2. `performance_project_scope_log`: append-only history of every insert or update (the table keeps only the last value), filled by the
--     trigger `performance_project_scope_log_row`. The Exceptions page lists the current-quarter changes with their reasons from it.
--  3. RLS, `to authenticated`, through get_my_role(): SELECT admin, super_admin and pm; INSERT, UPDATE, DELETE admin and super_admin;
--     developer, hr, marketing and client get nothing (Team Performance is management-only). The log is readable by the same roles and
--     written only by the trigger (SECURITY DEFINER, so the writer needs no insert right). The Hub route writes with adminClient after its
--     own admin check; the policies are the backstop for direct PostgREST.
--  Code degrades until this is applied (a missing table means every project counts).
-- Needs projects, profiles and get_my_role() (026). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists performance_project_scope_log_row on public.performance_project_scope;
-- drop function if exists public.performance_project_scope_log_row();
-- drop table if exists public.performance_project_scope_log;
-- drop table if exists public.performance_project_scope;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.projects') is null then
    raise exception 'Migration 234 needs the projects table';
  end if;
  if to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 234 needs get_my_role() (migration 026)';
  end if;
end $$;

-- ── 1. The list ───────────────────────────────────────────────────────────────
create table if not exists public.performance_project_scope (
  quarter text not null check (quarter ~ '^(\d{4}-Q[1-4]|2026-12-trial)$'),
  project_id uuid not null references public.projects(id) on delete cascade,
  counts boolean not null,
  set_by uuid references auth.users(id) on delete set null,
  set_at timestamptz not null default now(),
  reason text,
  primary key (quarter, project_id)
);

-- ── 2. The history ────────────────────────────────────────────────────────────
create table if not exists public.performance_project_scope_log (
  id bigint generated always as identity primary key,
  quarter text not null,
  project_id uuid not null,
  counts boolean not null,
  reason text,
  set_by uuid,
  set_at timestamptz not null default now()
);
create index if not exists performance_project_scope_log_quarter_idx on public.performance_project_scope_log (quarter, set_at desc);

create or replace function public.performance_project_scope_log_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.performance_project_scope_log (quarter, project_id, counts, reason, set_by, set_at)
  values (new.quarter, new.project_id, new.counts, new.reason, new.set_by, new.set_at);
  return new;
end;
$$;
revoke all on function public.performance_project_scope_log_row() from public, anon;
grant execute on function public.performance_project_scope_log_row() to authenticated, service_role;

drop trigger if exists performance_project_scope_log_row on public.performance_project_scope;
create trigger performance_project_scope_log_row
  after insert or update on public.performance_project_scope
  for each row
  execute function public.performance_project_scope_log_row();

-- ── 3. RLS ────────────────────────────────────────────────────────────────────
alter table public.performance_project_scope enable row level security;
alter table public.performance_project_scope_log enable row level security;
revoke all on table public.performance_project_scope from anon;
revoke all on table public.performance_project_scope_log from anon;
revoke insert, update, delete on table public.performance_project_scope_log from authenticated;

drop policy if exists performance_project_scope_read on public.performance_project_scope;
create policy performance_project_scope_read on public.performance_project_scope for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm'));
drop policy if exists performance_project_scope_insert on public.performance_project_scope;
create policy performance_project_scope_insert on public.performance_project_scope for insert to authenticated
  with check (get_my_role() in ('admin', 'super_admin'));
drop policy if exists performance_project_scope_update on public.performance_project_scope;
create policy performance_project_scope_update on public.performance_project_scope for update to authenticated
  using (get_my_role() in ('admin', 'super_admin')) with check (get_my_role() in ('admin', 'super_admin'));
drop policy if exists performance_project_scope_delete on public.performance_project_scope;
create policy performance_project_scope_delete on public.performance_project_scope for delete to authenticated
  using (get_my_role() in ('admin', 'super_admin'));

drop policy if exists performance_project_scope_log_read on public.performance_project_scope_log;
create policy performance_project_scope_log_read on public.performance_project_scope_log for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm'));

commit;
