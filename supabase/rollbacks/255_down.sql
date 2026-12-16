-- Rollback for migration 255 (task 630, Desk triage switches). Revert the code first, or the Settings screen shows its two switches disabled
-- ("needs migration 255") and the poll treats both as on. Dropping the columns forgets the admin's choices. Idempotent.
begin;
alter table public.desk_triage_settings drop column if exists mood_alerts;
alter table public.desk_triage_settings drop column if exists ai_priority;
commit;
