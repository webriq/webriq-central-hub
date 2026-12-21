-- Rollback of migration 263 (the same recipient roles in every Desk settings section, task 649).
-- It first rewrites rows that hold the new roles so the old CHECKs can be put back; those choices are lost (the section goes back to the roles it can hold).
begin;
alter table public.desk_triage_settings drop column if exists alert_recipient_profile_ids;
alter table public.desk_triage_settings drop column if exists alert_recipient_roles;

update public.ticket_check_settings set recipient_roles = array(
  select distinct case r when 'assigned_pm' then 'project_pm' else r end from unnest(recipient_roles) r where r in ('assignees', 'assigned_pm', 'project_pm', 'all_pm', 'admins'));
update public.desk_due_today_settings set recipient_roles = array(select r from unnest(recipient_roles) r where r in ('admins', 'all_pm'));
update public.desk_triage_settings set digest_recipient_roles = array(select r from unnest(digest_recipient_roles) r where r in ('admins', 'all_pm')) where digest_recipient_roles is not null;

alter table public.ticket_check_settings drop constraint if exists ticket_check_settings_recipient_roles_check;
alter table public.ticket_check_settings add constraint ticket_check_settings_recipient_roles_check check (recipient_roles <@ array['assignees', 'project_pm', 'all_pm', 'admins']);
alter table public.desk_due_today_settings drop constraint if exists desk_due_today_settings_recipient_roles_check;
alter table public.desk_due_today_settings add constraint desk_due_today_settings_recipient_roles_check check (recipient_roles <@ array['admins', 'all_pm']);
alter table public.desk_triage_settings drop constraint if exists desk_triage_settings_digest_recipient_roles_check;
alter table public.desk_triage_settings add constraint desk_triage_settings_digest_recipient_roles_check check (digest_recipient_roles <@ array['admins', 'all_pm']);
commit;
