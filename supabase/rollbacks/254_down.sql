-- Rollback for migration 254 (task 629, Desk Suggest reply). Revert the code first (the button and route), otherwise the route answers 409
-- not_migrated until this is re-applied. Logged desk_reply_suggest rows stay (the restored logs CHECK is NOT VALID). Idempotent.
begin;
delete from public.role_permissions where action = 'desk.suggest_reply';
delete from public.llm_config where orchestration_layer = 'desk_reply_suggest';
alter table public.llm_config drop constraint if exists llm_config_orchestration_layer_check;
alter table public.llm_config add constraint llm_config_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate','email_triage','ticket_check'));
alter table public.llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
alter table public.llm_invocation_logs add constraint llm_invocation_logs_orchestration_layer_check check (orchestration_layer in ('classification','assessment','planning','execution','digest','reply','wiki_lint','ops_chat','mockup_spec','wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate','email_triage','ticket_check')) not valid;
commit;
