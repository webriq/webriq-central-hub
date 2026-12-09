-- Task 596 — dry-run accuracy report for the AI email triage. READ-ONLY: run wrapped in `begin read only; … rollback;`.
-- Run in dry run for 1 week, then compare with this report before switching to live.
-- Day to day, the AI triage daily review digest (task 603: /api/cron/desk-triage-digest, Mon-Fri 08:00 Manila, and the Desk inbox
-- "AI verdicts" view) lists the would-be-hidden, unsure and staff-corrected verdicts; this report is the end-of-dry-run tally.
-- Go-live gate (agreed 2026-12-09): 0 false hides, ≥ 90% of non-tickets caught, severity exact ≥ 70%.
-- "What staff did" = 594's manual tag (not_a_ticket_source = 'manual'), a public staff reply, or neither. The AI's answer is never shown to
-- staff as a decision in dry run (only the panel), so staff actions are an independent label. Excludes test customers.
-- Set the window and threshold here:
\set since '''2026-12-10'''
\set threshold 80

with t as (
  select it.*, i.priority, i.not_a_ticket_kind, i.not_a_ticket_source, i.status,
         exists (select 1 from inbox_messages m where m.inbox_id = i.id and m.author_type = 'staff' and m.visibility = 'public') as staff_replied
  from inbox_triage it
  join inbox i on i.id = it.inbox_id
  left join customers c on c.customer_id = i.customer_id
  where it.mode = 'dry_run' and it.classified_at >= :since::timestamptz and coalesce(c.is_test, false) = false
),
labelled as (
  select *,
         (not_a_ticket_source = 'manual' and not_a_ticket_kind is not null) as staff_non_ticket,
         (ticket = 'NON_TICKET' and confidence >= :threshold) as ai_would_hide
  from t
)
-- 1. Ticket or not
select 'tickets' as section,
  count(*)                                                                          as classified,
  count(*) filter (where ai_would_hide and (staff_replied or not staff_non_ticket))   as false_hides,          -- must be 0
  count(*) filter (where ai_would_hide and staff_replied)                             as false_hides_replied,
  count(*) filter (where staff_non_ticket)                                            as staff_non_tickets,
  count(*) filter (where staff_non_ticket and ai_would_hide)                          as caught,
  round(100.0 * count(*) filter (where staff_non_ticket and ai_would_hide) / nullif(count(*) filter (where staff_non_ticket), 0), 1) as caught_pct, -- ≥ 90
  count(*) filter (where staff_non_ticket and not ai_would_hide)                      as missed_non_tickets
from labelled;

-- 2. False hides, one per row (to read; staff decide whether the AI or the label is wrong)
select it.inbox_id, i.ticket_number, it.reason, it.confidence, it.evidence->>'ticket' as quote, i.not_a_ticket_kind, i.status
from inbox_triage it join inbox i on i.id = it.inbox_id
where it.mode = 'dry_run' and it.classified_at >= :since::timestamptz and it.ticket = 'NON_TICKET' and it.confidence >= :threshold
  and (i.not_a_ticket_kind is null or i.not_a_ticket_source <> 'manual'
       or exists (select 1 from inbox_messages m where m.inbox_id = i.id and m.author_type = 'staff' and m.visibility = 'public'))
order by it.classified_at;

-- 3. Severity vs the priority staff left on the ticket (compared at report time; tickets only)
select it.severity as ai, i.priority as staff, count(*)
from inbox_triage it join inbox i on i.id = it.inbox_id
where it.mode = 'dry_run' and it.classified_at >= :since::timestamptz and it.ticket = 'TICKET'
group by 1, 2 order by 1, 2;
select round(100.0 * count(*) filter (where lower(it.severity) = i.priority) / nullif(count(*), 0), 1) as severity_exact_pct -- ≥ 70
from inbox_triage it join inbox i on i.id = it.inbox_id
where it.mode = 'dry_run' and it.classified_at >= :since::timestamptz and it.ticket = 'TICKET';

-- 4. Mood: alerts that live mode would have sent (for a PM to judge) and staff corrections
select it.inbox_id, i.ticket_number, it.mood, it.mood_current, it.severity, it.evidence->>'mood' as quote
from inbox_triage it join inbox i on i.id = it.inbox_id
where it.mode = 'dry_run' and it.classified_at >= :since::timestamptz and (it.would_alert or it.mood_override_at is not null)
order by it.classified_at;

-- 5. Cost and failures
select status, count(*), sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, round(avg(duration_ms)) as avg_ms
from llm_invocation_logs
where orchestration_layer = 'email_triage' and created_at >= :since::timestamptz
group by status;
