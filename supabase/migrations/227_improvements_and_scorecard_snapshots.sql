-- Migration 227: improvements register + daily / frozen-quarter scorecard snapshots (task 529, Team Performance)
--
-- What it does
--  1. `improvements`: the register behind the "Verified improvements" measure (10 points, 3 a quarter, counted in the quarter an entry
--     is VERIFIED). An entry moves proposed -> live -> verified.
--       * check improvements_verified_complete: a verified row has a wiki page, evidence, a before and an after number, a verifier and
--         verified_at, and the verifier is not the submitter (spec "Verified improvements"); check improvements_live_at: a live or verified
--         row has live_at.
--       * is_test (task 476 rules): set by the BEFORE INSERT trigger, never by the caller: a session insert takes get_my_is_test_user(),
--         a trusted insert (service_role / owner) takes the submitter's profiles.is_test_user. A RESTRICTIVE policy hides test rows from
--         non-Test Users (same shape as 181); the measure loader excludes them for everyone.
--       * RLS: staff (admin, super_admin, pm, developer, hr, marketing) read; staff insert their OWN row only (submitted_by = auth.uid(),
--         status proposed or live, nothing verified). No session UPDATE / DELETE (privileges revoked, no policy).
--       * Status changes go through two SECURITY DEFINER RPCs (house style of set_due_date / decide_deadline_change), each re-checking:
--           set_improvement_live(id)  : the submitter, or pm / admin / super_admin. Errors: not_found (P0002), not_permitted (42501),
--                                       already_verified (P0001). Live -> live is a no-op.
--           verify_improvement(id, evidence, metric_before, metric_after, wiki_page_id): my_permission('performance.verify_improvement')
--                                       <> 'none' (task 520), the caller is not the submitter, the entry is live, every field present.
--                                       Errors: not_permitted (42501), own_submission (P0001), not_live (P0001), already_verified (P0001),
--                                       missing_fields (P0001, DETAIL = comma-separated field names), wiki_page_not_found (P0001),
--                                       not_found (P0002).
--         Test rows are not_found for non-Test Users inside both. Grants per task 564 (revoke public, anon; grant authenticated,
--         service_role).
--       * improvements_guard_update (BEFORE UPDATE, backstop): a verified row is final; id, submitted_by, created_at and is_test never
--         change; a direct session update (authenticated / anon) is refused even if a policy is added later.
--  2. `scorecard_snapshots`: one row per (period_type, period, measure). `day` rows: the quarter-to-date numbers at the end of a Manila
--     day, written daily at 00:05 Manila by POST /api/cron/scorecard-snapshot (adminClient) for "since yesterday". `quarter` rows: the
--     final numbers, written once when the quarter's D15 window closes (frozen = true). measure = the six keys + 'team'. points are
--     UNROUNDED (the team row holds the unrounded sum of the measured points; `complete` says whether all six were measured).
--     The December 2026 trial writes day rows with quarter = '2026-12-trial' and never quarter rows (R18).
--       * RLS: staff read. No write privilege for authenticated / anon (only service_role writes).
--       * scorecard_snapshots_frozen_guard (BEFORE UPDATE OR DELETE): a frozen row can never change or be deleted, service_role included
--         (D15: a frozen quarter is never recomputed). TRUNCATE is revoked from service_role too.
--  The daily job is NOT scheduled here: supabase/manual/227b_scorecard_snapshot_cron.sql (Vault pattern of migration 171), run by Allen.
--
-- Requires 196 (my_permission), 181 (get_my_is_test_user, profiles.is_test_user), 149 (wiki_pages), 026 (get_my_role).
-- 222 seeds performance.verify_improvement (my_permission falls back to 'none' for pm without it, so apply 222 first; it is applied).
-- Idempotent. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim; dropping the tables loses the register and every snapshot, frozen quarters included) ─────
-- drop function if exists public.verify_improvement(uuid, text, text, text, uuid);
-- drop function if exists public.set_improvement_live(uuid);
-- drop table if exists public.improvements;
-- drop function if exists public.improvements_set_is_test();
-- drop function if exists public.improvements_guard_update();
-- drop table if exists public.scorecard_snapshots;
-- drop function if exists public.scorecard_snapshots_frozen_guard();
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 227 needs migration 196 (my_permission) applied first';
  end if;
  if to_regprocedure('public.get_my_is_test_user()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'is_test_user') then
    raise exception 'Migration 227 needs migration 181 (get_my_is_test_user, profiles.is_test_user) applied first';
  end if;
  if to_regclass('public.wiki_pages') is null then
    raise exception 'Migration 227 needs migration 149 (wiki_pages) applied first';
  end if;
  if to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 227 needs get_my_role() (migration 026)';
  end if;
end $$;

-- ── 1. improvements ───────────────────────────────────────────────────────────
create table if not exists public.improvements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (btrim(title) <> ''),
  description text,
  status text not null default 'proposed' check (status in ('proposed', 'live', 'verified')),
  live_at timestamptz,
  wiki_page_id uuid references public.wiki_pages (id) on delete restrict,
  evidence text,
  metric_before text,
  metric_after text,
  submitted_by uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  verified_by uuid references public.profiles (id) on delete restrict,
  verified_at timestamptz,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  constraint improvements_live_at check (status = 'proposed' or live_at is not null),
  constraint improvements_verified_complete check (
    status <> 'verified' or (
      wiki_page_id is not null
      and nullif(btrim(evidence), '') is not null
      and nullif(btrim(metric_before), '') is not null
      and nullif(btrim(metric_after), '') is not null
      and verified_by is not null
      and verified_at is not null
      and verified_by <> submitted_by
    )
  )
);
create index if not exists improvements_verified_at_idx on public.improvements (verified_at) where status = 'verified';

alter table public.improvements enable row level security;
revoke all on table public.improvements from anon;
revoke update, delete, truncate on table public.improvements from authenticated;
grant select, insert on table public.improvements to authenticated;
grant all on table public.improvements to service_role;

drop policy if exists improvements_staff_read on public.improvements;
create policy improvements_staff_read on public.improvements for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));

drop policy if exists improvements_insert_own on public.improvements;
create policy improvements_insert_own on public.improvements for insert to authenticated
  with check (
    get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing')
    and submitted_by = auth.uid()
    and status in ('proposed', 'live')
    and verified_by is null and verified_at is null
    and evidence is null and metric_before is null and metric_after is null
  );

drop policy if exists improvements_test_hidden on public.improvements;
create policy improvements_test_hidden on public.improvements as restrictive for select to authenticated
  using (not is_test or get_my_is_test_user());

-- is_test comes from the submitter, never from the caller; live_at is stamped for an entry created live.
create or replace function public.improvements_set_is_test()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.is_test := coalesce(get_my_is_test_user(), false);
  else
    new.is_test := coalesce((select p.is_test_user from public.profiles p where p.id = new.submitted_by), false);
  end if;
  if new.status in ('live', 'verified') and new.live_at is null then
    new.live_at := now();
  end if;
  return new;
end;
$$;
revoke all on function public.improvements_set_is_test() from public, anon;
grant execute on function public.improvements_set_is_test() to authenticated, service_role;

drop trigger if exists improvements_set_is_test on public.improvements;
create trigger improvements_set_is_test
  before insert on public.improvements
  for each row execute function public.improvements_set_is_test();

create or replace function public.improvements_guard_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    raise exception 'not_permitted' using errcode = '42501', hint = 'use set_improvement_live / verify_improvement';
  end if;
  if old.status = 'verified' then
    raise exception 'already_verified' using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id or new.submitted_by is distinct from old.submitted_by
     or new.created_at is distinct from old.created_at or new.is_test is distinct from old.is_test then
    raise exception 'immutable_column' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.improvements_guard_update() from public, anon;
grant execute on function public.improvements_guard_update() to authenticated, service_role;

drop trigger if exists improvements_guard_update on public.improvements;
create trigger improvements_guard_update
  before update on public.improvements
  for each row execute function public.improvements_guard_update();

-- ── RPCs ──────────────────────────────────────────────────────────────────────
create or replace function public.set_improvement_live(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.improvements%rowtype;
  v_role text := get_my_role();
begin
  if auth.uid() is null or coalesce(v_role, 'client') not in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  select * into v from improvements where id = p_id for update;
  if not found or (v.is_test and not get_my_is_test_user()) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v.submitted_by <> auth.uid() and v_role not in ('pm', 'admin', 'super_admin') then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  if v.status = 'verified' then
    raise exception 'already_verified' using errcode = 'P0001';
  end if;
  if v.status = 'proposed' then
    update improvements set status = 'live', live_at = now() where id = p_id returning * into v;
  end if;
  return jsonb_build_object('id', v.id, 'status', v.status, 'live_at', v.live_at);
end;
$$;
revoke all on function public.set_improvement_live(uuid) from public, anon;
grant execute on function public.set_improvement_live(uuid) to authenticated, service_role;

create or replace function public.verify_improvement(p_id uuid, p_evidence text, p_metric_before text, p_metric_after text, p_wiki_page_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.improvements%rowtype;
  v_wiki uuid;
  v_missing text[] := '{}';
begin
  if auth.uid() is null or (select my_permission('performance.verify_improvement')) = 'none' then
    raise exception 'not_permitted' using errcode = '42501';
  end if;
  select * into v from improvements where id = p_id for update;
  if not found or (v.is_test and not get_my_is_test_user()) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v.submitted_by = auth.uid() then
    raise exception 'own_submission' using errcode = 'P0001';
  end if;
  if v.status = 'verified' then
    raise exception 'already_verified' using errcode = 'P0001';
  end if;
  if v.status <> 'live' then
    raise exception 'not_live' using errcode = 'P0001';
  end if;
  v_wiki := coalesce(p_wiki_page_id, v.wiki_page_id);
  if nullif(btrim(coalesce(p_evidence, '')), '') is null then v_missing := array_append(v_missing, 'evidence'); end if;
  if nullif(btrim(coalesce(p_metric_before, '')), '') is null then v_missing := array_append(v_missing, 'metric_before'); end if;
  if nullif(btrim(coalesce(p_metric_after, '')), '') is null then v_missing := array_append(v_missing, 'metric_after'); end if;
  if v_wiki is null then v_missing := array_append(v_missing, 'wiki_page_id'); end if;
  if cardinality(v_missing) > 0 then
    raise exception 'missing_fields' using errcode = 'P0001', detail = array_to_string(v_missing, ',');
  end if;
  if not exists (select 1 from wiki_pages w where w.id = v_wiki) then
    raise exception 'wiki_page_not_found' using errcode = 'P0001';
  end if;
  update improvements
     set status = 'verified', evidence = btrim(p_evidence), metric_before = btrim(p_metric_before), metric_after = btrim(p_metric_after),
         wiki_page_id = v_wiki, verified_by = auth.uid(), verified_at = now()
   where id = p_id
  returning * into v;
  return jsonb_build_object('id', v.id, 'status', v.status, 'verified_at', v.verified_at, 'verified_by', v.verified_by);
end;
$$;
revoke all on function public.verify_improvement(uuid, text, text, text, uuid) from public, anon;
grant execute on function public.verify_improvement(uuid, text, text, text, uuid) to authenticated, service_role;

-- ── 2. scorecard_snapshots ────────────────────────────────────────────────────
create table if not exists public.scorecard_snapshots (
  id bigint generated always as identity primary key,
  period_type text not null check (period_type in ('day', 'quarter')),
  period date not null,
  quarter text not null,
  measure text not null check (measure in ('ontime', 'sla', 'firstpass', 'rework', 'process', 'improve', 'team')),
  good numeric,
  total numeric,
  points numeric not null,
  nothing_due boolean not null default false,
  complete boolean,
  frozen boolean not null default false,
  created_at timestamptz not null default now(),
  constraint scorecard_snapshots_unique unique (period_type, period, measure),
  constraint scorecard_snapshots_frozen_is_quarter check (not frozen or period_type = 'quarter'),
  constraint scorecard_snapshots_no_trial_quarter check (period_type = 'day' or quarter ~ '^\d{4}-Q[1-4]$')
);
create index if not exists scorecard_snapshots_team_day_idx on public.scorecard_snapshots (quarter, period desc) where measure = 'team' and period_type = 'day';

alter table public.scorecard_snapshots enable row level security;
revoke all on table public.scorecard_snapshots from anon, authenticated;
grant select on table public.scorecard_snapshots to authenticated;
grant select, insert, update, delete on table public.scorecard_snapshots to service_role;
revoke truncate on table public.scorecard_snapshots from service_role;

drop policy if exists scorecard_snapshots_staff_read on public.scorecard_snapshots;
create policy scorecard_snapshots_staff_read on public.scorecard_snapshots for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr', 'marketing'));

create or replace function public.scorecard_snapshots_frozen_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.frozen then
    raise exception 'snapshot_frozen' using errcode = 'P0001', detail = old.quarter || ' ' || old.measure;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.scorecard_snapshots_frozen_guard() from public, anon;
grant execute on function public.scorecard_snapshots_frozen_guard() to authenticated, service_role;

drop trigger if exists scorecard_snapshots_frozen_guard on public.scorecard_snapshots;
create trigger scorecard_snapshots_frozen_guard
  before update or delete on public.scorecard_snapshots
  for each row execute function public.scorecard_snapshots_frozen_guard();

commit;
