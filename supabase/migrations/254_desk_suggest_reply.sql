-- Migration 254: Desk "Suggest reply" with AI (task 629)
--
-- What it does
--  1. LLM layer `desk_reply_suggest`. CONSTRAINTS TOUCHED (rebuilt exactly as 245 did, list = 245's + desk_reply_suggest):
--       public.llm_config.llm_config_orchestration_layer_check          (dropped and re-added, validated)
--       public.llm_invocation_logs.llm_invocation_logs_orchestration_layer_check (dropped and re-added NOT VALID, so old rows are never re-checked)
--     No other constraint, table, policy or function is touched.
--  2. llm_config row `desk_reply_suggest`: provider and model_id COPIED at apply time from the active `email_triage` row (the fast triage model);
--     if email_triage is missing it falls back to the active `classification` row and raises a NOTICE. No model id is written in this file. max_tokens
--     700, temperature 0.3 (a draft, not a classifier). An admin can point it elsewhere later; a re-run never overwrites that (on conflict do nothing).
--  3. role_permissions seed for the new catalog key `desk.suggest_reply`: one row per (role, action): pm 'all', developer / marketing / hr / client
--     'none' (admin and super_admin are never stored). These are the catalog defaults = desk.reply's defaults (src/lib/permissions/catalog.ts,
--     DESK_REPLY_DEFAULTS); the check scripts assert they match. App-only key (no RLS change). The history trigger is switched off for the seed
--     so initial values don't show up as changes. Idempotent.
--  No SECURITY DEFINER function, so no revoke/grant pair is needed.
--  Code degrades until this is applied: the route answers 409 not_migrated ("Suggest reply needs migration 254"); the catalog default
--  already gives pm / admin / super_admin the key. Needs 001 (llm_config, llm_invocation_logs), 196 (role_permissions) and 245 (the CHECK lists
--  this one extends). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim; also supabase/rollbacks/254_down.sql) ────────────────
-- delete from public.role_permissions where action = 'desk.suggest_reply';
-- delete from public.llm_config where orchestration_layer = 'desk_reply_suggest';
-- alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
-- alter table public.llm_config add constraint llm_config_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate','email_triage','ticket_check'));
-- alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
-- alter table public.llm_invocation_logs add constraint llm_invocation_logs_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate','email_triage','ticket_check')) not valid;
-- ────────────────────────────────────────────────────────────────────────────
-- (Rolling back keeps any logged desk_reply_suggest rows: the restored logs CHECK is NOT VALID, so old rows stay and new ones are refused.)

begin;

do $$
begin
  if to_regclass('public.llm_config') is null or to_regclass('public.llm_invocation_logs') is null then
    raise exception 'Migration 254 needs llm_config and llm_invocation_logs (migration 001)';
  end if;
  if to_regclass('public.role_permissions') is null then
    raise exception 'Migration 254 needs role_permissions (migration 196)';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'llm_config_orchestration_layer_check' and pg_get_constraintdef(oid) like '%ticket_check%') then
    raise exception 'Migration 254 needs migration 245 (the ticket_check layer) applied first';
  end if;
end $$;

-- ── 1. Layer CHECKs ───────────────────────────────────────────────────────────
alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
alter table public.llm_config
  add constraint llm_config_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate',
      'email_triage','ticket_check','desk_reply_suggest'
    ));

alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
alter table public.llm_invocation_logs
  add constraint llm_invocation_logs_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate',
      'email_triage','ticket_check','desk_reply_suggest'
    )) not valid;

-- ── 2. The llm_config row: same provider and model as email_triage ───────────
do $$
begin
  if not exists (select 1 from public.llm_config where orchestration_layer = 'email_triage' and is_active) then
    raise notice 'Migration 254: no active email_triage llm_config row; desk_reply_suggest falls back to the active classification row';
  end if;
end $$;

insert into public.llm_config (orchestration_layer, provider, model_id, max_tokens, temperature, is_active, notes)
select 'desk_reply_suggest', c.provider, c.model_id, 700, 0.3, true,
       'Drafts a reply for the Desk Reply composer from the ticket thread, the KB and earlier staff replies (task 629). Copied from email_triage; change it here to switch models.'
from public.llm_config c
where c.is_active and c.orchestration_layer in ('email_triage', 'classification')
order by (c.orchestration_layer = 'email_triage') desc
limit 1
on conflict (orchestration_layer) do nothing;

-- ── 3. Role permission defaults for desk.suggest_reply ───────────────────────
alter table public.role_permissions disable trigger role_permissions_log;

insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'desk.suggest_reply', 'all', null),
  ('developer', 'desk.suggest_reply', 'none', null),
  ('marketing', 'desk.suggest_reply', 'none', null),
  ('hr', 'desk.suggest_reply', 'none', null),
  ('client', 'desk.suggest_reply', 'none', null)
on conflict (role, action) do nothing;

alter table public.role_permissions enable trigger role_permissions_log;

-- Fails the migration (rolls everything back) if the seed or the row didn't land.
do $$
begin
  if (select count(*) from public.role_permissions where action = 'desk.suggest_reply') < 5 then
    raise exception 'Migration 254: desk.suggest_reply seed rows missing';
  end if;
  if not exists (select 1 from public.llm_config where orchestration_layer = 'desk_reply_suggest') then
    raise exception 'Migration 254: no llm_config row for desk_reply_suggest (no active email_triage or classification row to copy)';
  end if;
end $$;

commit;
