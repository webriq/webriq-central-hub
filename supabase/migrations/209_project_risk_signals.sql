-- Migration 209 (renumbered from 197 at the merge with main): per-project risk signals in one round trip (task 535)
--
-- Feeds the Projects nav panels' at-risk badges and the By customer view. Replaces the app's
-- chunked per-table queries (_nav-panel/_load-nav-counts.ts) with one call; the app keeps those
-- queries as the fallback until this is applied. Only COUNTS are computed here — the decision
-- ("at risk" and why) stays in src/lib/projects/at-risk.ts.
--
-- Definitions must match the TypeScript fallback exactly:
--   open task      = status not in ('closed','Closed') and kind = 'task' (checklist rows are never tasks)
--   overdue task   = open task with due_date < p_today
--   open ticket    = status not in ('closed','Closed')
--   stale ticket   = open ticket with due_date < p_today
--                    or coalesce(updated_at, created_at) < p_ticket_stale_before
--   last activity  = newest of task updated_at, task comment created_at, time log created_at and
--                    ticket updated_at at or after p_activity_since; null when none
--
-- SECURITY INVOKER: RLS applies exactly as for the session-client queries it replaces (test data
-- hidden from non-Test Users, developer/marketing visibility). STABLE, read-only.
--
-- Depends on migration 163 (tasks.kind). Written, not applied — apply manually, after 163.

create or replace function public.project_risk_signals(
  p_project_ids          uuid[],
  p_today                date,
  p_activity_since       timestamptz,
  p_ticket_stale_before  timestamptz
)
returns table (
  project_id       uuid,
  open_tasks       integer,
  overdue_tasks    integer,
  open_tickets     integer,
  stale_tickets    integer,
  last_activity_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  with ids as (
    select unnest(p_project_ids) as project_id
  ),
  task_counts as (
    select t.project_id,
           count(*)::int                                  as open_tasks,
           count(*) filter (where t.due_date < p_today)::int as overdue_tasks
    from public.tasks t
    where t.project_id = any (p_project_ids)
      and t.kind = 'task'
      and t.status not in ('closed', 'Closed')
    group by t.project_id
  ),
  ticket_counts as (
    select k.project_id,
           count(*)::int as open_tickets,
           count(*) filter (
             where k.due_date < p_today
                or coalesce(k.updated_at, k.created_at) < p_ticket_stale_before
           )::int        as stale_tickets
    from public.tickets k
    where k.project_id = any (p_project_ids)
      and k.status not in ('closed', 'Closed')
    group by k.project_id
  ),
  activity as (
    select project_id, max(at) as last_activity_at
    from (
      select t.project_id, t.updated_at as at
      from public.tasks t
      where t.project_id = any (p_project_ids) and t.updated_at >= p_activity_since
      union all
      select t.project_id, c.created_at
      from public.task_comments c
      join public.tasks t on t.id = c.task_id
      where t.project_id = any (p_project_ids) and c.created_at >= p_activity_since
      union all
      select l.project_id, l.created_at
      from public.time_logs l
      where l.project_id = any (p_project_ids) and l.created_at >= p_activity_since
      union all
      select k.project_id, k.updated_at
      from public.tickets k
      where k.project_id = any (p_project_ids) and k.updated_at >= p_activity_since
    ) a
    group by project_id
  )
  select ids.project_id,
         coalesce(tc.open_tasks, 0),
         coalesce(tc.overdue_tasks, 0),
         coalesce(kc.open_tickets, 0),
         coalesce(kc.stale_tickets, 0),
         act.last_activity_at
  from ids
  left join task_counts   tc  on tc.project_id  = ids.project_id
  left join ticket_counts kc  on kc.project_id  = ids.project_id
  left join activity      act on act.project_id = ids.project_id;
$$;

grant execute on function public.project_risk_signals(uuid[], date, timestamptz, timestamptz) to authenticated;
