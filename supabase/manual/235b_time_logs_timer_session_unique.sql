-- Manual 235b: one time log per timer session (follow-up to the timer/stop claim fix)
--
-- What it does
--  POST /api/v2/timer/stop now claims the active timer before logging, so two concurrent stops no longer insert the same session
--  twice. This index makes the database refuse a second log for one session, whatever writes it.
--  Key: (employee_id, timeline->0->>'at') for source = 'timer'. The first timeline event is the session's start and
--  time_logs.timeline is never rewritten; start_time is NOT used because editing a log's period (task 440) changes it.
--  Rows with no timeline (manual, imported, pre-095) have a null key and are not constrained.
--
-- Why manual: the index cannot be created while duplicates exist, so this ABORTS (listing them) until they are cleaned up.
--
-- Step 1 — review the duplicates (keeps the earliest-created row of each session):
--   select employee_id, timeline->0->>'at' as session_start, count(*), array_agg(id order by created_at) as ids,
--          array_agg(hours order by created_at) as hours, array_agg(note order by created_at) as notes
--     from public.time_logs
--    where source = 'timer' and timeline->0->>'at' is not null
--    group by 1, 2 having count(*) > 1;
--
-- Step 2 — once reviewed, delete the extras (their breaks move to the kept row first; timer_breaks.time_log_id is on delete set null):
--   begin;
--   with ranked as (
--     select id, first_value(id) over w as keep_id, row_number() over w as rn
--       from public.time_logs
--      where source = 'timer' and timeline->0->>'at' is not null
--     window w as (partition by employee_id, timeline->0->>'at' order by created_at, id)
--   ), extras as (select id, keep_id from ranked where rn > 1),
--   moved as (
--     update public.timer_breaks b set time_log_id = e.keep_id from extras e where b.time_log_id = e.id  -- skip if 168 is not applied
--   )
--   delete from public.time_logs t using extras e where t.id = e.id;
--   commit;
--
-- Step 3 — run this file.
--
-- Rollback: drop index if exists public.time_logs_timer_session_uniq;

begin;

do $$
declare
  v_dupes int;
begin
  select count(*) into v_dupes from (
    select 1 from public.time_logs
     where source = 'timer' and timeline->0->>'at' is not null
     group by employee_id, timeline->0->>'at' having count(*) > 1
  ) d;
  if v_dupes > 0 then
    raise exception '% timer session(s) have more than one time log; run steps 1-2 in this file''s header first', v_dupes;
  end if;
end $$;

-- Takes a SHARE lock on time_logs while it builds (writes wait); the table is small enough to do this inline.
create unique index if not exists time_logs_timer_session_uniq
  on public.time_logs (employee_id, (timeline->0->>'at'))
  where source = 'timer';

commit;
