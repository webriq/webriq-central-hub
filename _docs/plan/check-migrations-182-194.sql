-- Read-only check: which of migrations 182–194 are live in production (2026-12-04, manager).
-- Run in the Supabase SQL editor. SELECT-only: changes nothing.
-- Already confirmed over REST (service key, read-only) on 2026-12-04:
--   182 user_preferences table, 184 tasks_density column, 185 inbox.deleted_at, 186 inbox.unread_count/seen_at,
--   190 inbox_messages.deleted_at, 194 application/json in customer-assets / user-drive / onboarding-assets,
--   192 data renamed (14 FlowForge rows, 0 "Discrete Development").
-- This script covers the parts REST can't see: functions, triggers, policies, constraints, indexes.

select * from (values
  ('182 user_preferences table',
     case when to_regclass('public.user_preferences') is not null then 'applied' else 'MISSING' end),
  ('183 ensure_general_tasklist()',
     case when exists (select 1 from pg_proc where proname = 'ensure_general_tasklist') then 'applied' else 'MISSING' end),
  ('183 trigger tasks_default_general_tasklist',
     case when exists (select 1 from pg_trigger where tgname = 'tasks_default_general_tasklist' and not tgisinternal) then 'applied' else 'MISSING' end),
  ('183 trigger project_deliverables_protect_general',
     case when exists (select 1 from pg_trigger where tgname = 'project_deliverables_protect_general' and not tgisinternal) then 'applied' else 'MISSING' end),
  ('184 move_task()',
     case when exists (select 1 from pg_proc where proname = 'move_task') then 'applied' else 'MISSING' end),
  ('184 project_task_comment_counts()',
     case when exists (select 1 from pg_proc where proname = 'project_task_comment_counts') then 'applied' else 'MISSING' end),
  ('184 user_preferences.tasks_density',
     case when exists (select 1 from information_schema.columns where table_name = 'user_preferences' and column_name = 'tasks_density') then 'applied' else 'MISSING' end),
  ('185 inbox.deleted_at',
     case when exists (select 1 from information_schema.columns where table_name = 'inbox' and column_name = 'deleted_at') then 'applied' else 'MISSING' end),
  ('186 inbox.unread_count',
     case when exists (select 1 from information_schema.columns where table_name = 'inbox' and column_name = 'unread_count') then 'applied' else 'MISSING' end),
  ('186 trigger inbox_messages_count_client',
     case when exists (select 1 from pg_trigger where tgname = 'inbox_messages_count_client' and not tgisinternal) then 'applied' else 'MISSING' end),
  ('186 inbox in supabase_realtime',
     case when exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'inbox') then 'applied' else 'MISSING' end),
  ('187 my_test_project_ids()',
     case when exists (select 1 from pg_proc where proname = 'my_test_project_ids') then 'applied' else 'MISSING' end),
  ('187 tasks_created_at_idx',
     case when to_regclass('public.tasks_created_at_idx') is not null then 'applied' else 'MISSING' end),
  ('187 tickets_created_at_idx',
     case when to_regclass('public.tickets_created_at_idx') is not null then 'applied' else 'MISSING' end),
  ('187 tasks/tickets policies use (select fn()) InitPlans',
     (select count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') like '%SELECT get_my_role()%')::text
             || ' of ' || count(*) filter (where coalesce(qual, '') || coalesce(with_check, '') like '%get_my_role()%')::text
             || ' role-checking policies wrapped (applied when equal)'
        from pg_policies
       where schemaname = 'public' and tablename in ('tasks', 'tickets'))),
  ('188 wiki_pages_product_check has 6 products',
     (select case when pg_get_constraintdef(oid) like '%Citation Grader%' and pg_get_constraintdef(oid) like '%StackShift II%'
                  then 'applied' else 'OLD: ' || pg_get_constraintdef(oid) end
        from pg_constraint where conname = 'wiki_pages_product_check')),
  ('192 customer_products_classification_check has FlowForge',
     (select case when bool_or(pg_get_constraintdef(oid) like '%FlowForge%') then 'applied' else 'MISSING' end
        from pg_constraint where conrelid = 'public.customer_products'::regclass and contype = 'c')),
  ('193 stackshift_orders_staff_read includes pm',
     (select case when qual like '%''pm''%' then 'applied' else 'OLD: ' || qual end
        from pg_policies where tablename = 'stackshift_orders' and policyname = 'stackshift_orders_staff_read')),
  ('194 customer-assets allows application/json',
     (select case when 'application/json' = any (allowed_mime_types) then 'applied' else 'MISSING' end
        from storage.buckets where id = 'customer-assets'))
) as t(check_name, status);
