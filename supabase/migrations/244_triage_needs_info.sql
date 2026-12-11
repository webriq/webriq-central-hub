-- Migration 244: AI triage says whether a ticket needs more information from the client (task 618)
--
-- What it does
--  Adds three nullable columns to `inbox_triage` (migration 235), filled by the email poll for TICKET verdicts only (null for NON_TICKET, and
--  for every row triaged before this):
--    needs_info          boolean  true = a developer couldn't start without asking the client something
--    needs_info_missing  text[]   what to ask for (short items; the code keeps at most 5, each at most 60 characters)
--    needs_info_evidence text     a short quote from the email (at most 300 characters, like the other quotes)
--  Display only (the ticket's AI triage panel, a "Needs info" chip on the Inbox row, a "Needs more info" digest section), in dry run and live
--  alike: nothing here changes a ticket's status, priority or replies.
--
-- Idempotent (add column if not exists). No CHECK constraints on purpose: the code clamps the values, and a refused insert would lose the
-- whole triage row. No new policies: 235's staff-only select policy covers new columns, and its guard trigger refuses every session write.
-- That trigger's "AI answer can't change" list is 235's own columns, so these three are not frozen against service-role updates (nothing
-- updates them: the poll inserts once with ignoreDuplicates).
-- The code works before this is applied (a missing column → the row is stored and read without these fields; nothing is shown).
-- Needs migration 235. WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- alter table public.inbox_triage drop column if exists needs_info_evidence;
-- alter table public.inbox_triage drop column if exists needs_info_missing;
-- alter table public.inbox_triage drop column if exists needs_info;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.inbox_triage') is null then
    raise exception 'Migration 244 needs inbox_triage (migration 235)';
  end if;
end $$;

alter table public.inbox_triage
  add column if not exists needs_info boolean,
  add column if not exists needs_info_missing text[],
  add column if not exists needs_info_evidence text;

comment on column public.inbox_triage.needs_info is 'Task 618: AI says a developer could not start without asking the client something (TICKET only; null for NON_TICKET and older rows). Display only.';
comment on column public.inbox_triage.needs_info_missing is 'Task 618: what to ask the client for (at most 5 short items).';
comment on column public.inbox_triage.needs_info_evidence is 'Task 618: short quote from the email behind needs_info.';

commit;
