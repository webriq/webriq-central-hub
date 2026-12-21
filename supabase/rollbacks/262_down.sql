-- Rollback of migration 262 (choose who receives the AI triage digest, task 646): the digest goes back to every admin, super admin and PM.
begin;
alter table public.desk_triage_settings drop column if exists digest_recipient_profile_ids;
alter table public.desk_triage_settings drop column if exists digest_recipient_roles;
commit;
