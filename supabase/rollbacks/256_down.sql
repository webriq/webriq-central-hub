-- Rollback for migration 256 (task 631): removes the AI reply settings. Suggest reply then runs on today's defaults.
drop table if exists public.desk_reply_settings;
