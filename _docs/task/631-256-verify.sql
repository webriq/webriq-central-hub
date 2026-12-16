-- Task 631 — read-only check after Allen applies migration 256 (run as: begin read only; \i this file; rollback;). Expect: 1 row, defaults, RLS on, 2 policies.
select count(*) as rows_expected_1, bool_and(enabled) as enabled_true, min(past_reply_days) as days_90, min(draft_length) as length_medium, bool_and(house_rules = '') as rules_empty from public.desk_reply_settings;
select relrowsecurity as rls_on from pg_class where oid = 'public.desk_reply_settings'::regclass;
select policyname, cmd from pg_policies where tablename = 'desk_reply_settings' order by policyname; -- desk_reply_settings_admin_update (UPDATE), desk_reply_settings_read (SELECT; its qual must contain the coalesce(get_my_role(), 'client') <> 'client' clause)
select grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_name = 'desk_reply_settings' and grantee in ('anon', 'authenticated') group by grantee; -- authenticated = SELECT,UPDATE; anon = nothing
select position('client' in qual) > 0 as read_policy_excludes_client from pg_policies where tablename = 'desk_reply_settings' and policyname = 'desk_reply_settings_read'; -- true
