-- Migration 195: "translate" LLM layer — Translate-to-English button on task/ticket descriptions (task 509)
-- APPLIED to production 2026-12-03 (verified 2026-12-04: llm_config row active, both check constraints). Before it was applied, getModel("translate") throws "No active llm_config" and
-- POST /api/v2/translate-description answers 503 { code: "not_configured" }; the button shows
-- "Translation isn't set up yet". Nothing else depends on it.

alter table llm_config drop constraint if exists llm_config_orchestration_layer_check;
alter table llm_config
  add constraint llm_config_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate'
    ));

alter table llm_invocation_logs drop constraint if exists llm_invocation_logs_orchestration_layer_check;
alter table llm_invocation_logs
  add constraint llm_invocation_logs_orchestration_layer_check
    check (orchestration_layer in (
      'classification','assessment','planning','execution',
      'digest','reply','wiki_lint','ops_chat','mockup_spec',
      'wiki_pdf_classify','wiki_pdf_transcribe','project_merge','translate'
    ));

insert into llm_config (orchestration_layer, model_id, max_tokens, temperature, notes)
values (
  'translate',
  'claude-haiku-4-5-20251001',
  8000,
  0.10,
  'Haiku: translates a task/ticket description (HTML) into English, preserving markup and URLs (task 509). Never writes to the item.'
)
on conflict (orchestration_layer) do update set
  model_id    = excluded.model_id,
  max_tokens  = excluded.max_tokens,
  temperature = excluded.temperature,
  notes       = excluded.notes,
  updated_at  = now();
