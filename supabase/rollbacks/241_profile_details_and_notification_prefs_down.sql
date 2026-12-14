-- Rollback for migration 241 (task 662). Users' contact details are lost. Push mutes live in the
-- pre-existing notification_preferences (migration 025) and are kept.
begin;
drop table if exists public.profile_private_details;
commit;
