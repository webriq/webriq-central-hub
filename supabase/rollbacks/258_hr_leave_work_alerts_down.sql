-- Rollback for migration 258, formerly 240 (task 661). The at-risk step then finds no table, logs, and the
-- "Out today" notice keeps working; re-applying 258 makes already-reported items report once more.
drop table if exists public.hr_leave_work_alerts;
