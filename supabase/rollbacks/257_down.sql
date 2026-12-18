-- Rollback for migration 257 (task 638): removes the SLA deadline history and puts back the admin write policy on sla_policies.
-- WARNING: dropping sla_policy_versions DELETES THE WHOLE HISTORY of saved changes. Afterwards the score reads sla_policies again (the 218 values, not the days
-- saved in Settings), so every ticket, including those created after a saved change, is judged on those days again. Run it only if that is what you want.
begin;
drop table if exists public.sla_policy_versions;
drop function if exists public.sla_policy_versions_stamp();
drop function if exists public.sla_policy_versions_guard();
drop policy if exists sla_policies_admin_write on public.sla_policies;
create policy sla_policies_admin_write on public.sla_policies for all to authenticated
  using (get_my_role() in ('admin', 'super_admin')) with check (get_my_role() in ('admin', 'super_admin'));
-- What authenticated had on sla_policies before 257 (checked on the local chain 001-256 in 638-257.sql-check.sh): every right below, from the default privileges. anon had none (218).
grant insert, update, delete, truncate, references, trigger on table public.sla_policies to authenticated;
do $$ begin
  if current_setting('server_version_num')::int >= 170000 then execute 'grant maintain on table public.sla_policies to authenticated'; end if;
end $$;
commit;
