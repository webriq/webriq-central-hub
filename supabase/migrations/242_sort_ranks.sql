-- Migration 242 (was 232; renumbered 2026-12-10 — Allen's 232_escalation_ticket_pm_fallback shares the number): sort ranks for the text "enums" the cross-project listings sort by (task 589)
--
-- What it does
--  Quick Links › Tasks (/dashboard/tasks) and Desk › Tickets (/desk/tickets) are paginated on the server, so their header sorts are PostgREST
--  ORDER BYs. tasks.priority, tasks.status, tickets.severity and tickets.status are free text: an ORDER BY on them is alphabetical
--  (critical, high, low, none, normal). This adds STORED GENERATED smallint ranks the listings order by instead:
--   1. tasks.priority_rank    critical 0, high 1, normal 2, low 3, anything else 4        (= PRIORITY_ORDER, src/lib/tasks/task-sort.ts)
--   2. tasks.status_rank      pipeline order 0..7, canonical + legacy Zoho spellings     (= STATUS_ORDER ∘ normalizeStatus, _pm-shared.tsx;
--                             anything else 0, as normalizeStatus() falls back to 'open')
--   3. tickets.status_rank    same CASE as 2
--   4. tickets.severity_rank  Show stopper 0, Critical 1, Major 2, Minor 3, anything else 4 (= SEVERITY_ORDER / normalizeSeverity())
--  Note (task 589 follow-up, after this was applied): the Status header was switched to A–Z, ordering by the plain `status`
--  column, so 2 and 3 are currently unused (kept; drop in a later migration if they stay unused). 1 and 4 are in use.
--  No index, policy or function: RLS is untouched, and the columns are read-only (a generated column rejects explicit writes; no code path
--  writes whole rows back — audited in _docs/task/589-sortable-list-columns.md).
--
-- Operational note: adding a STORED generated column rewrites the table under an ACCESS EXCLUSIVE lock. Apply off-peak.
-- Until this is applied the listings fall back to their default order for the status / priority / severity sorts (42703 retry).
-- Independent of every other pending migration. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- alter table public.tasks   drop column if exists priority_rank, drop column if exists status_rank;
-- alter table public.tickets drop column if exists severity_rank, drop column if exists status_rank;
-- ────────────────────────────────────────────────────────────────────────────

alter table public.tasks add column if not exists priority_rank smallint generated always as (
  case priority
    when 'critical' then 0
    when 'high'     then 1
    when 'normal'   then 2
    when 'low'      then 3
    else 4
  end
) stored;

alter table public.tasks add column if not exists status_rank smallint generated always as (
  case status
    when 'open'                then 0 when 'Open'                then 0
    when 'in_progress'         then 1 when 'In Progress'         then 1
    when 'ready_for_qa'        then 2 when 'Ready for QA/QC'     then 2
    when 'testing_completed'   then 3 when 'Testing Completed'   then 3
    when 'for_client_approval' then 4 when 'For Client Approval' then 4
    when 'ready_to_merge'      then 5 when 'Ready to Merge'      then 5
    when 'post_live_qa'        then 6 when 'Post-live QA/QC'     then 6 when 'Post Live QA' then 6
    when 'closed'              then 7 when 'Closed'              then 7
    else 0
  end
) stored;

alter table public.tickets add column if not exists status_rank smallint generated always as (
  case status
    when 'open'                then 0 when 'Open'                then 0
    when 'in_progress'         then 1 when 'In Progress'         then 1
    when 'ready_for_qa'        then 2 when 'Ready for QA/QC'     then 2
    when 'testing_completed'   then 3 when 'Testing Completed'   then 3
    when 'for_client_approval' then 4 when 'For Client Approval' then 4
    when 'ready_to_merge'      then 5 when 'Ready to Merge'      then 5
    when 'post_live_qa'        then 6 when 'Post-live QA/QC'     then 6 when 'Post Live QA' then 6
    when 'closed'              then 7 when 'Closed'              then 7
    else 0
  end
) stored;

alter table public.tickets add column if not exists severity_rank smallint generated always as (
  case severity
    when 'Show stopper' then 0
    when 'Critical'     then 1
    when 'Major'        then 2
    when 'Minor'        then 3
    else 4
  end
) stored;
