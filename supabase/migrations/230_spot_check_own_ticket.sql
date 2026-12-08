-- Migration 230: spot-check reviewers cannot mark a Desk ticket they worked on (task 581, Team Performance D6)
--
-- What it does
--  Replaces spot_check_mark_line() (migration 229) with the same function plus one check, right after own_project:
--    own_ticket   the item is a Desk ticket (entity_type 'inbox', which never has a project) and the caller wrote a staff message on its
--                 thread: inbox_messages.author_type = 'staff' and author_id = auth.uid(), a reply or an internal note, SOFT-DELETED
--                 MESSAGES INCLUDED (deleting a reply never clears the block)                                                    (42501)
--  Before 230, 229's own_project check ran only when project_id was set, so the PM who handled a ticket could review it.
--  Same signature, SECURITY DEFINER, search_path, revoke / grant as 229. No table or data change. Idempotent (create or replace).
--  The app checks the same rule first (src/lib/scorecard/spot-check-handled.ts, reviewerBlock), so the UI blocks it before 230 is applied;
--  230 is the database backstop for a direct RPC call. Needs 229 and inbox_messages. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- Re-run section 5 of supabase/migrations/229_spot_checks.sql (its `create or replace function public.spot_check_mark_line ...` block and
-- the revoke / grant lines that follow it). That restores the function without the own_ticket check. Nothing else to undo.
-- ────────────────────────────────────────────────────────────────────────────
--
-- ─── Post-apply check (read-only) ────────────────────────────────────────────
-- select position('own_ticket' in prosrc) > 0 as has_own_ticket, prosecdef as security_definer, proconfig as config
--   from pg_proc where oid = 'public.spot_check_mark_line(uuid, text, text, text)'::regprocedure;
--   -- expect: has_own_ticket = true, security_definer = true, config = {search_path=public}
-- select grantee, privilege_type from information_schema.routine_privileges
--  where routine_schema = 'public' and routine_name = 'spot_check_mark_line' order by grantee;
--   -- expect: authenticated EXECUTE, service_role EXECUTE (plus the owner); no anon, no PUBLIC
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.spot_check_mark_line(uuid, text, text, text)') is null then
    raise exception 'Migration 230 needs spot_check_mark_line() (migration 229)';
  end if;
  if to_regclass('public.inbox_messages') is null or to_regclass('public.spot_check_items') is null then
    raise exception 'Migration 230 needs inbox_messages and spot_check_items';
  end if;
end $$;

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
  -- 230: a Desk item has no project; whoever wrote a staff message on its thread (a reply or an internal note, soft-deleted ones included,
  -- so deleting a reply never clears it) handled it and cannot review it.
  if it.entity_type = 'inbox' and exists (
    select 1 from inbox_messages im where im.inbox_id = it.entity_id and im.author_type = 'staff' and im.author_id = auth.uid()
  ) then
    raise exception 'own_ticket' using errcode = '42501';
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
