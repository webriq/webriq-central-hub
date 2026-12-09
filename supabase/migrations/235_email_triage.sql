-- Migration 235: AI triage of incoming Desk email (task 596)
--
-- What it does
--  1. desk_triage_settings: one row. mode 'off' (default: the email poll behaves exactly as before 596) | 'dry_run' (classify and store,
--     change nothing) | 'live' (AI priority, 594 tag on confident non-tickets, no customer confirmation for them, mood alerts).
--     nonticket_threshold (50-100, default 80): the confidence a NON_TICKET needs before live mode tags it. Staff with desk.view_inbox read it;
--     admins / super_admins change it (Settings › Desk triage, written with the session client so this RLS is the second gate).
--  2. inbox_triage: the AI answer for a new email thread, one row per ticket. STAFF-ONLY: a separate table because inbox_client_read lets a
--     client read every column of their own inbox rows, and the client mood must never reach a client. Select needs desk.view_inbox and the
--     inbox row visible to the caller (so test-hidden tickets stay hidden). No insert/update/delete policy: the poll (service role) writes, and
--     staff mood corrections go through PATCH /api/desk/tickets/[id]/mood (desk.set_status, then adminClient with an explicit mood_override_by).
--     Guard trigger `inbox_triage_guard`: refuses any write from a session (authenticated / anon), even if a policy is added later; and once a
--     row exists its AI answer (ticket, reason, severity, mood, evidence, confidence, model, mode, classified_at) can't change. Only
--     mood_current, mood_override_by / _at, alerted_at and applied may.
--  3. llm_config / llm_invocation_logs: 'email_triage' added to both orchestration_layer CHECKs (195's list + email_triage), and an
--     email_triage llm_config row copied from the active 'classification' row (provider and model; no model id written here).
--  Code degrades until this is applied: the poll reads the settings, gets 42P01 and runs with triage off; the mood pill is hidden.
-- Needs 001 (llm_config, llm_invocation_logs), 147 (inbox), 196 (my_permission). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop table if exists public.inbox_triage;
-- drop function if exists public.inbox_triage_guard();
-- drop table if exists public.desk_triage_settings;
-- delete from public.llm_config where orchestration_layer = 'email_triage';
-- alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
-- alter table public.llm_config add constraint llm_config_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate'));
-- alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
-- alter table public.llm_invocation_logs add constraint llm_invocation_logs_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate')) not valid;
-- ────────────────────────────────────────────────────────────────────────────
-- (Rolling back keeps any logged email_triage rows: the restored logs CHECK is NOT VALID, so old rows stay and new ones are refused.)

begin;

do $$
begin
  if to_regclass('public.inbox') is null then
    raise exception 'Migration 235 needs the inbox table (migration 147)';
  end if;
  if to_regclass('public.llm_config') is null or to_regclass('public.llm_invocation_logs') is null then
    raise exception 'Migration 235 needs llm_config and llm_invocation_logs (migration 001)';
  end if;
  if to_regprocedure('public.my_permission(text)') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception 'Migration 235 needs my_permission() (migration 196) and get_my_role()';
  end if;
end $$;

-- ── 1. Settings ───────────────────────────────────────────────────────────────
create table if not exists public.desk_triage_settings (
  id                  boolean primary key default true check (id),
  mode                text not null default 'off' check (mode in ('off', 'dry_run', 'live')),
  nonticket_threshold integer not null default 80 check (nonticket_threshold between 50 and 100),
  updated_by          uuid references public.profiles(id) on delete set null,
  updated_at          timestamptz not null default now()
);
insert into public.desk_triage_settings (id) values (true) on conflict (id) do nothing;

alter table public.desk_triage_settings enable row level security;
drop policy if exists desk_triage_settings_staff_read on public.desk_triage_settings;
create policy desk_triage_settings_staff_read on public.desk_triage_settings for select to authenticated
  using ((select my_permission('desk.view_inbox')) <> 'none');
drop policy if exists desk_triage_settings_admin_update on public.desk_triage_settings;
create policy desk_triage_settings_admin_update on public.desk_triage_settings for update to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin'))
  with check ((select get_my_role()) in ('admin', 'super_admin'));

-- ── 2. Triage answers ─────────────────────────────────────────────────────────
create table if not exists public.inbox_triage (
  inbox_id         uuid primary key references public.inbox(id) on delete cascade,
  ticket           text not null check (ticket in ('TICKET', 'NON_TICKET')),
  reason           text check (reason in ('newsletter', 'appreciation', 'auto_reply', 'notification', 'spam', 'misdirected')),
  severity         text check (severity in ('CRITICAL', 'HIGH', 'NORMAL', 'LOW')),
  mood             text not null check (mood in ('SATISFIED', 'NEUTRAL', 'FRUSTRATED', 'IRATE')),
  evidence         jsonb not null default '{}'::jsonb,
  confidence       integer not null check (confidence between 0 and 100),
  model            text,
  mode             text not null check (mode in ('dry_run', 'live')),
  applied          boolean not null default false,
  would_alert      boolean not null default false,
  alerted_at       timestamptz,
  classified_at    timestamptz not null default now(),
  mood_current     text check (mood_current in ('SATISFIED', 'NEUTRAL', 'FRUSTRATED', 'IRATE')),
  mood_override_by uuid references public.profiles(id) on delete set null,
  mood_override_at timestamptz,
  constraint inbox_triage_reason_matches check ((ticket = 'NON_TICKET') = (reason is not null)),
  constraint inbox_triage_severity_matches check (ticket = 'TICKET' or severity is null)
);
create index if not exists inbox_triage_classified_idx on public.inbox_triage (classified_at desc);

alter table public.inbox_triage enable row level security;
drop policy if exists inbox_triage_staff_select on public.inbox_triage;
create policy inbox_triage_staff_select on public.inbox_triage for select to authenticated
  using (
    (select my_permission('desk.view_inbox')) <> 'none'
    and exists (select 1 from public.inbox i where i.id = inbox_triage.inbox_id)
  );

-- Not SECURITY DEFINER (runs as the writer), so no revoke/grant pair is needed.
create or replace function public.inbox_triage_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    raise exception 'inbox_triage is written by the email poll and the mood route only' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (
       new.inbox_id      is distinct from old.inbox_id
    or new.ticket        is distinct from old.ticket
    or new.reason        is distinct from old.reason
    or new.severity      is distinct from old.severity
    or new.mood          is distinct from old.mood
    or new.evidence      is distinct from old.evidence
    or new.confidence    is distinct from old.confidence
    or new.model         is distinct from old.model
    or new.mode          is distinct from old.mode
    or new.classified_at is distinct from old.classified_at
  ) then
    raise exception 'the AI answer on inbox_triage cannot be changed (only mood_current, mood_override_*, alerted_at, applied)' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists inbox_triage_guard on public.inbox_triage;
create trigger inbox_triage_guard
  before insert or update or delete on public.inbox_triage
  for each row execute function public.inbox_triage_guard();

-- ── 3. LLM layer ──────────────────────────────────────────────────────────────
alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
alter table public.llm_config
  add constraint llm_config_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate',
      'email_triage'
    ));

alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
alter table public.llm_invocation_logs
  add constraint llm_invocation_logs_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate',
      'email_triage'
    ));

-- Same provider and model as the classification layer (Haiku today). An admin can point it elsewhere later; a re-run never overwrites that.
insert into public.llm_config (orchestration_layer, provider, model_id, max_tokens, temperature, is_active, notes)
select 'email_triage', c.provider, c.model_id, 1024, 0, true,
       'Haiku-class: triages a new Desk email thread (ticket or not, severity, client mood) at intake (task 596). Copied from classification.'
from public.llm_config c
where c.orchestration_layer = 'classification' and c.is_active
on conflict (orchestration_layer) do nothing;

commit;
