-- 239 (task 607): allow llm_config.provider = 'openrouter' (OpenRouter as a third AI provider, opt-in per feature).
-- Widens the CHECK added in 004_schema_corrections.sql (real name in production: llm_config_provider_check).
-- No llm_config row changes: all features stay on 'anthropic'.
-- Safe to re-run (drop-if-exists then add).
--
-- Rollback (only valid while no row uses 'openrouter'; switch those rows back to 'anthropic' first):
--   alter table llm_config drop constraint if exists llm_config_provider_check;
--   alter table llm_config add constraint llm_config_provider_check check (provider in ('anthropic', 'openai'));

alter table llm_config drop constraint if exists llm_config_provider_check;
alter table llm_config add constraint llm_config_provider_check check (provider in ('anthropic', 'openai', 'openrouter'));
