-- Task 525 post-apply check (read-only). RAISES (the run fails) if anything is missing; prints a notice when all is in place.
-- Run after migration 229 AND the manual step supabase/manual/229b_spot_check_draw_cron.sql.
do $$
declare
  n int;
begin
  if to_regclass('public.spot_checks') is null or to_regclass('public.spot_check_items') is null or to_regclass('public.checklist_templates') is null
     or to_regprocedure('public.spot_check_mark_line(uuid, text, text, text)') is null then
    raise exception '525: migration 229 not applied (spot_checks / spot_check_items / checklist_templates / spot_check_mark_line missing)';
  end if;

  select count(*) into n from public.checklist_templates where work_type in ('support_fix', 'stackshift_i_build', 'general_task') and active;
  if n <> 3 then raise exception '525: expected 3 active checklist templates, found % (S6: the PMs must supply the real lines before the first draw)', n; end if;

  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('spot_checks', 'spot_check_items', 'checklist_templates') and cmd = 'SELECT' and roles = '{authenticated}';
  if n <> 3 then raise exception '525: expected a staff read policy on each of the 3 tables, found %', n; end if;

  if has_table_privilege('authenticated', 'public.spot_check_items', 'insert') or has_table_privilege('authenticated', 'public.spot_check_items', 'update')
     or has_table_privilege('authenticated', 'public.spot_checks', 'insert') or has_table_privilege('anon', 'public.spot_check_items', 'select') then
    raise exception '525: a table grant is too wide (authenticated may write, or anon may read)';
  end if;
  if has_function_privilege('anon', 'public.spot_check_mark_line(uuid, text, text, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.spot_check_mark_line(uuid, text, text, text)', 'execute') then
    raise exception '525: spot_check_mark_line must be executable by authenticated and not by anon';
  end if;

  if to_regclass('cron.job') is null then
    raise exception '525: pg_cron is not installed; run supabase/manual/229b_spot_check_draw_cron.sql';
  end if;
  if not exists (select 1 from cron.job where jobname = 'spot-check-draw' and schedule = '30 16 * * *' and command like '%vault.decrypted_secrets%') then
    raise exception '525: the spot-check-draw cron job is missing. Run supabase/manual/229b_spot_check_draw_cron.sql (no month is drawn until it exists)';
  end if;
  raise notice '525 post-apply check: OK';
end $$;
