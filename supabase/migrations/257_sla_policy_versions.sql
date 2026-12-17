-- Migration 257: Settings › SLA deadlines — the SLA days per severity, as an append-only history (task 638)
--
-- What it does
--  1. sla_policy_versions: one row per saved change of a severity's days. Columns: severity, reply_days (first reply within), close_days (closed
--     within), effective_from, set_by, set_at, based_on. Whole days 0-60 (0 = the same Manila day), close_days >= reply_days. A ticket uses the latest row of
--     its CURRENT severity whose effective_from <= the ticket's created_at, so a change applies to tickets created after it and earlier tickets keep
--     the days they started with. One row per (severity, effective_from).
--  2. Seed: one row per severity with effective_from 1970-01-01 (before every ticket), COMPUTED from the current sla_policies rows with the same rule the code
--     uses today (business_days keep their number, minute units = 0 = same day), so every SLA result is identical until the first edit. A severity with no
--     sla_policies row gets today's days (critical 0/0, high 0/1, normal 1/3, low 1/5). If sla_policies holds values this table cannot (a value above 60, or a
--     fix limit shorter than the reply limit) the migration stops with a message instead of changing a result: look at the rows and decide.
--  3. The database, not the request, decides who and when. A BEFORE INSERT trigger (for every caller, service_role included) sets set_by = auth.uid(),
--     set_at = now() and effective_from = the later of the clock and 1 microsecond after the severity's latest row (so two saves can never tie or go backwards).
--  4. Two admins saving at once: the trigger takes a per-severity advisory lock, then requires based_on to be the id of the severity's latest row (the version the
--     admin was looking at). If someone saved first the insert fails with SQLSTATE 40001 ("changed by someone else") and nothing is stored. The code inserts
--     the severities in a fixed order, so two multi-severity saves cannot deadlock.
--  5. Append-only: UPDATE, DELETE and TRUNCATE are refused by triggers for every caller. Browser roles also have no policy or grant for them.
--  6. Rights: everything is revoked from public, anon and authenticated first (table and sequence, TRUNCATE and MAINTAIN included), then authenticated gets SELECT and
--     INSERT only; service_role keeps full rights (the scorecard loader reads with adminClient). RLS: staff read (admin, super_admin, pm, developer, hr,
--     marketing, as in 218); only admin and super_admin insert, through get_my_role(). Nothing for clients or anon. The trigger functions are SECURITY INVOKER with a
--     fixed search_path and no execute for public / anon / authenticated.
--  7. sla_policies loses its admin write policy (sla_policies_admin_write, from 218). It stays as the fallback before this migration and for the window columns; nothing in the Hub writes to it, and an
--     edit there would no longer change any score, so the write path is closed to avoid a second, silent place to change the days. Reads are unchanged.
--     The table rights are closed too: INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER (and MAINTAIN on Postgres 17+) are revoked from anon and authenticated, which got them
--     from Supabase's default privileges (218 only revoked anon); SELECT stays for authenticated. service_role is untouched. Without this a browser role holding a bare UPDATE right
--     is stopped only by RLS having no policy.
-- Code degrades until this is applied: the Settings section says "Needs migration 257" and the score reads sla_policies exactly as before.
-- WRITTEN, NOT APPLIED. Needs 218 (sla_policies) and get_my_role().
--
-- ─── Rollback (also supabase/rollbacks/257_down.sql) ──────────────────────────
-- Dropping the table DELETES THE WHOLE HISTORY of saved changes. Afterwards the score reads sla_policies again (the 218 values, not the days saved here), so every ticket
-- is judged on those days again, including tickets created after a saved change. Run it only if that is what you want.
-- drop table if exists public.sla_policy_versions;
-- drop function if exists public.sla_policy_versions_stamp();
-- drop function if exists public.sla_policy_versions_guard();
-- drop policy if exists sla_policies_admin_write on public.sla_policies;
-- create policy sla_policies_admin_write on public.sla_policies for all to authenticated using (get_my_role() in ('admin', 'super_admin')) with check (get_my_role() in ('admin', 'super_admin'));
-- grant insert, update, delete, truncate, references, trigger on table public.sla_policies to authenticated;   -- plus maintain on Postgres 17+ (the down file does it)
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.sla_policies') is null then
    raise exception 'Migration 257 needs sla_policies (migration 218)';
  end if;
  if to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 257 needs get_my_role() (migration 026)';
  end if;
end $$;

create table if not exists public.sla_policy_versions (
  id             bigint generated always as identity primary key,
  severity       text not null check (severity in ('low', 'normal', 'high', 'critical')),
  reply_days     integer not null check (reply_days between 0 and 60),
  close_days     integer not null check (close_days between 0 and 60),
  effective_from timestamptz not null default now(),
  set_by         uuid,
  set_at         timestamptz not null default now(),
  based_on       bigint,
  check (close_days >= reply_days)
);
create unique index if not exists sla_policy_versions_severity_from on public.sla_policy_versions (severity, effective_from);

-- Seed from sla_policies (see 2). Only when the table is empty, so a re-run never adds a second starting row.
do $$
declare bad text;
begin
  if exists (select 1 from public.sla_policy_versions) then return; end if;
  create temporary table _sla_seed on commit drop as
    select d.severity,
           case when p.severity is null then d.reply else case p.response_unit when 'business_days' then p.response_value else 0 end end as reply_days,
           case when p.severity is null then d.close else case p.resolution_unit when 'business_days' then p.resolution_value else 0 end end as close_days
      from (values ('critical', 0, 0), ('high', 0, 1), ('normal', 1, 3), ('low', 1, 5)) d(severity, reply, close)
      left join public.sla_policies p on p.severity = d.severity;
  select string_agg(severity || ' ' || reply_days || '/' || close_days, ', ') into bad
    from _sla_seed where reply_days not between 0 and 60 or close_days not between 0 and 60 or close_days < reply_days;
  if bad is not null then
    raise exception 'Migration 257 stopped: sla_policies holds days this table cannot store (reply/close): %. Nothing was changed.', bad;
  end if;
  insert into public.sla_policy_versions (severity, reply_days, close_days, effective_from, set_by, set_at)
    select severity, reply_days, close_days, '1970-01-01 00:00:00+00', null, now() from _sla_seed;
end $$;

-- Who and when are the database's; the save must be based on the latest row of the severity.
create or replace function public.sla_policy_versions_stamp()
returns trigger language plpgsql set search_path = public, pg_temp as $$
declare latest_id bigint; latest_from timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('sla_policy_versions:' || new.severity, 0));
  select id, effective_from into latest_id, latest_from from public.sla_policy_versions
    where severity = new.severity order by effective_from desc, id desc limit 1;
  if latest_id is not null and new.based_on is distinct from latest_id then
    raise exception 'The % deadlines were changed by someone else. Reload and try again.', new.severity using errcode = '40001';
  end if;
  new.set_by := auth.uid();
  new.set_at := now();
  new.effective_from := greatest(clock_timestamp(), coalesce(latest_from + interval '1 microsecond', clock_timestamp()));
  return new;
end $$;

create or replace function public.sla_policy_versions_guard()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'sla_policy_versions is append-only' using errcode = '42501';
end $$;

drop trigger if exists sla_policy_versions_stamp on public.sla_policy_versions;
create trigger sla_policy_versions_stamp before insert on public.sla_policy_versions for each row execute function public.sla_policy_versions_stamp();
drop trigger if exists sla_policy_versions_no_change on public.sla_policy_versions;
create trigger sla_policy_versions_no_change before update or delete on public.sla_policy_versions for each row execute function public.sla_policy_versions_guard();
drop trigger if exists sla_policy_versions_no_truncate on public.sla_policy_versions;
create trigger sla_policy_versions_no_truncate before truncate on public.sla_policy_versions for each statement execute function public.sla_policy_versions_guard();

revoke all on function public.sla_policy_versions_stamp() from public, anon, authenticated;
revoke all on function public.sla_policy_versions_guard() from public, anon, authenticated;

alter table public.sla_policy_versions enable row level security;
revoke all on table public.sla_policy_versions from public, anon, authenticated;
revoke all on sequence public.sla_policy_versions_id_seq from public, anon, authenticated;
grant select, insert on table public.sla_policy_versions to authenticated;
grant all on table public.sla_policy_versions to service_role;
grant all on sequence public.sla_policy_versions_id_seq to service_role;

drop policy if exists sla_policy_versions_staff_read on public.sla_policy_versions;
create policy sla_policy_versions_staff_read on public.sla_policy_versions for select to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));
drop policy if exists sla_policy_versions_admin_insert on public.sla_policy_versions;
create policy sla_policy_versions_admin_insert on public.sla_policy_versions for insert to authenticated
  with check ((select get_my_role()) in ('admin', 'super_admin'));

-- 7. No second place to change the days.
drop policy if exists sla_policies_admin_write on public.sla_policies;
revoke insert, update, delete, truncate, references, trigger on table public.sla_policies from anon, authenticated;
do $$ begin
  if current_setting('server_version_num')::int >= 170000 then execute 'revoke maintain on table public.sla_policies from anon, authenticated'; end if;
end $$;

commit;
