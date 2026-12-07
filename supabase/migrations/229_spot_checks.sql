-- Migration 229: monthly process-compliance spot-checks (task 525, Team Performance D6, R7, R8, R14, R20)
--
-- What it does
--  1. checklist_templates: one row per work type (support_fix | stackshift_i_build | general_task), `lines` = [{key, label, required}].
--     Seeded with PLACEHOLDER lines (S6: the PMs supply the real ones; an admin edits `lines` with SQL until a UI exists). The seed is
--     `on conflict (work_type) do nothing`, so a re-run never overwrites an edit.
--  2. spot_checks: one row per drawn month. `month` = the FIRST DAY OF THE SAMPLED MONTH (the month whose closed work was drawn).
--     `drawn_at` = when it was drawn; `due_on` (Manila date) = the draw date + 8 business days (R20), stored so the database can judge the lock.
--  3. spot_check_items: the sample. `lines` is a SNAPSHOT of the template at draw time (editing a template later cannot change an item
--     mid-review), `auto` = lines decided by the system, frozen at draw ({"has_due_date": "r8_no_due_date"}: R8; its result is pre-set to
--     'fail' in `results` and cannot be changed), `results` = {line_key: 'pass'|'fail'}, `passed` = null until every line has a result, then
--     true only if every REQUIRED line passed. entity_id has no foreign key (task | inbox | project_deliverable).
--  4. RLS: staff (admin, super_admin, pm, developer) read all three tables. No insert / update / delete grant for authenticated: the draw
--     writes with the service role (cron route), reviews go through spot_check_mark_line().
--  5. spot_check_mark_line(item, line, result, note): the ONLY way a reviewer writes, SECURITY DEFINER, called with the caller's session
--     (authenticated). It re-checks everything inside, so a direct RPC call is as safe as the route:
--       not_reviewer  role not in (pm, admin, super_admin) (developer never), or my_permission('performance.spot_check') = 'none'   (42501)
--       own_project   the caller is a project_members member of the item's project (D6, locked rule)                                  (42501)
--       locked        Manila today > spot_checks.due_on (the due date itself is still open)                                          (P0001)
--       auto_line     the line is system-decided and cannot be changed                                                               (22023)
--       invalid_line / invalid_result                                                                                                  (22023)
--       note_required every line has a result, at least one is 'fail' and there is no note                                            (P0001)
--       not_found                                                                                                                      (P0002)
--     It locks the row (`for update`), merges the one line into `results` atomically (two clicks never lose a line), stamps reviewer_id /
--     reviewed_at and computes `passed`. A note-only call ({note}) is the same function with line = null.
--     R7 (unreviewed after the lock counts as a fail) is a SCORING rule applied by the loader; no row is rewritten.
--  Needs 196 (my_permission), 222 (performance.spot_check seed), 181 (is_test, for the prerequisite) and project_members. WRITTEN, NOT APPLIED.
--  The monthly schedule is the manual step supabase/manual/229b_spot_check_draw_cron.sql (Vault pattern, fail-loud).
--
-- ─── Rollback (verbatim; run 229b's rollback first if it was applied) ──────────
-- drop function if exists public.spot_check_mark_line(uuid, text, text, text);
-- drop table if exists public.spot_check_items;
-- drop table if exists public.spot_checks;
-- drop table if exists public.checklist_templates;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.my_permission(text)') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 229 needs my_permission() (migration 196) and get_my_role() (026)';
  end if;
  if to_regclass('public.project_members') is null then
    raise exception 'Migration 229 needs project_members';
  end if;
end $$;

-- ── 1. Templates ──────────────────────────────────────────────────────────────
create table if not exists public.checklist_templates (
  id         uuid primary key default gen_random_uuid(),
  work_type  text not null unique check (work_type in ('support_fix', 'stackshift_i_build', 'general_task')),
  lines      jsonb not null check (jsonb_typeof(lines) = 'array'),
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.checklist_templates (work_type, lines) values
  ('general_task', '[
    {"key":"has_due_date","label":"The task had a committed due date","required":true},
    {"key":"required_fields","label":"Required fields filled (estimate, assignee)","required":true},
    {"key":"thorough_checking","label":"The work was thoroughly checked before delivery","required":true},
    {"key":"documented","label":"Notes or documentation are complete","required":true}]'::jsonb),
  ('stackshift_i_build', '[
    {"key":"has_due_date","label":"The item had a committed due date","required":true},
    {"key":"thorough_checking","label":"The build was thoroughly checked before delivery","required":true},
    {"key":"no_supabase_errors","label":"No Supabase errors","required":true},
    {"key":"login_checkout_cart","label":"Login, checkout and cart work","required":true},
    {"key":"documented","label":"Notes or documentation are complete","required":true}]'::jsonb),
  ('support_fix', '[
    {"key":"reply_complete","label":"The customer reply was complete and clear","required":true},
    {"key":"fix_verified","label":"The fix was verified","required":true},
    {"key":"documented","label":"Notes or documentation are complete","required":true}]'::jsonb)
on conflict (work_type) do nothing;

-- ── 2. The drawn month ────────────────────────────────────────────────────────
create table if not exists public.spot_checks (
  month       date primary key check (extract(day from month) = 1),
  drawn_at    timestamptz not null default now(),
  due_on      date not null,
  population  int not null check (population >= 0),
  sample_size int not null check (sample_size >= 0)
);

-- ── 3. The sample ─────────────────────────────────────────────────────────────
create table if not exists public.spot_check_items (
  id          uuid primary key default gen_random_uuid(),
  month       date not null references public.spot_checks (month),
  entity_type text not null check (entity_type in ('task', 'inbox', 'project_deliverable')),
  entity_id   uuid not null,
  project_id  uuid,
  work_type   text not null check (work_type in ('support_fix', 'stackshift_i_build', 'general_task')),
  lines       jsonb not null check (jsonb_typeof(lines) = 'array'),
  auto        jsonb not null default '{}'::jsonb,
  results     jsonb not null default '{}'::jsonb,
  note        text,
  passed      boolean,
  reviewer_id uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at  timestamptz not null default now(),
  unique (month, entity_type, entity_id)
);
create index if not exists spot_check_items_month_idx on public.spot_check_items (month);

-- ── 4. RLS and grants ─────────────────────────────────────────────────────────
alter table public.checklist_templates enable row level security;
alter table public.spot_checks enable row level security;
alter table public.spot_check_items enable row level security;
revoke all on public.checklist_templates, public.spot_checks, public.spot_check_items from anon, authenticated;
grant select on public.checklist_templates, public.spot_checks, public.spot_check_items to authenticated;
grant all on public.checklist_templates, public.spot_checks, public.spot_check_items to service_role;

drop policy if exists checklist_templates_staff_read on public.checklist_templates;
create policy checklist_templates_staff_read on public.checklist_templates for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
drop policy if exists spot_checks_staff_read on public.spot_checks;
create policy spot_checks_staff_read on public.spot_checks for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));
drop policy if exists spot_check_items_staff_read on public.spot_check_items;
create policy spot_check_items_staff_read on public.spot_check_items for select to authenticated
  using (get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));

-- ── 5. The reviewer's write ───────────────────────────────────────────────────
create or replace function public.spot_check_mark_line(p_item uuid, p_line text default null, p_result text default null, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  it        public.spot_check_items%rowtype;
  v_due     date;
  v_results jsonb;
  v_note    text;
  v_all     boolean;
  v_fail    boolean;
  v_passed  boolean;
  l         jsonb;
begin
  -- who: D6 is a locked rule (pm, admin, super_admin; a developer never), plus the configurable key (admin / super_admin always 'all')
  if get_my_role() not in ('pm', 'admin', 'super_admin') or (select my_permission('performance.spot_check')) = 'none' then
    raise exception 'not_reviewer' using errcode = '42501';
  end if;
  select * into it from spot_check_items where id = p_item for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if it.project_id is not null and exists (select 1 from project_members m where m.project_id = it.project_id and m.user_id = auth.uid()) then
    raise exception 'own_project' using errcode = '42501';
  end if;
  select due_on into v_due from spot_checks where month = it.month;
  if (now() at time zone 'Asia/Manila')::date > v_due then
    raise exception 'locked' using errcode = 'P0001';
  end if;

  v_results := it.results;
  if p_line is not null then
    if p_result is null or p_result not in ('pass', 'fail') then
      raise exception 'invalid_result' using errcode = '22023';
    end if;
    if not exists (select 1 from jsonb_array_elements(it.lines) e where e ->> 'key' = p_line) then
      raise exception 'invalid_line' using errcode = '22023';
    end if;
    if it.auto ? p_line then
      raise exception 'auto_line' using errcode = '22023';
    end if;
    v_results := v_results || jsonb_build_object(p_line, p_result);
  elsif p_note is null then
    raise exception 'invalid_line' using errcode = '22023';
  end if;
  v_note := case when p_note is null then it.note else nullif(btrim(p_note), '') end;

  select bool_and(v_results ? (e ->> 'key')), coalesce(bool_or(v_results ->> (e ->> 'key') = 'fail'), false)
    into v_all, v_fail from jsonb_array_elements(it.lines) e;
  v_all := coalesce(v_all, false);
  if v_all and v_fail and v_note is null then
    raise exception 'note_required' using errcode = 'P0001';
  end if;
  if v_all then
    v_passed := true;
    for l in select * from jsonb_array_elements(it.lines) loop
      if coalesce((l ->> 'required')::boolean, true) and v_results ->> (l ->> 'key') is distinct from 'pass' then
        v_passed := false;
      end if;
    end loop;
  else
    v_passed := null;
  end if;

  update spot_check_items
     set results = v_results, note = v_note, passed = v_passed, reviewer_id = auth.uid(), reviewed_at = now()
   where id = p_item;
  return jsonb_build_object('id', p_item, 'results', v_results, 'note', v_note, 'passed', v_passed, 'complete', v_all);
end $$;
revoke all on function public.spot_check_mark_line(uuid, text, text, text) from public, anon;
grant execute on function public.spot_check_mark_line(uuid, text, text, text) to authenticated, service_role;

commit;
