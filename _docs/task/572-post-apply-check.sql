-- Task 572 post-apply check (read-only). RAISES (the run fails) if anything is missing; prints a notice when all is in place.
-- Run after migration 225 AND the manual step supabase/manual/225b_ticket_attachments_storage_test_hidden.sql.
do $$
declare
  n int;
begin
  if to_regprocedure('public.is_test_inbox_message(uuid)') is null or to_regprocedure('public.is_test_ticket_attachment_path(text)') is null then
    raise exception '572: migration 225 not applied (is_test_inbox_message / is_test_ticket_attachment_path missing)';
  end if;

  select count(*) into n from pg_policies
   where schemaname = 'public' and tablename = 'attachments' and permissive = 'RESTRICTIVE' and roles = '{authenticated}'
     and ((policyname = 'attachments_test_inbox_hidden' and cmd = 'SELECT')
       or (policyname = 'attachments_test_inbox_insert_guard' and cmd = 'INSERT'));
  if n <> 2 then raise exception '572: expected 2 RESTRICTIVE authenticated policies on attachments from migration 225, found %', n; end if;

  if to_regclass('public.attachments_storage_path_idx') is null then
    raise exception '572: index attachments_storage_path_idx missing';
  end if;

  select count(*) into n from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and permissive = 'RESTRICTIVE' and roles = '{authenticated}'
     and ((policyname = 'ticket_attachments_test_hidden' and cmd = 'SELECT')
       or (policyname = 'ticket_attachments_test_insert_guard' and cmd = 'INSERT'));
  if n <> 2 then
    raise exception '572: storage.objects is missing the RESTRICTIVE policies ticket_attachments_test_hidden (SELECT) / ticket_attachments_test_insert_guard (INSERT) for authenticated (found %). Run supabase/manual/225b_ticket_attachments_storage_test_hidden.sql (the bucket is still readable for test threads'' files)', n;
  end if;

  if has_function_privilege('anon', 'public.is_test_inbox_message(uuid)', 'execute')
     or has_function_privilege('anon', 'public.is_test_ticket_attachment_path(text)', 'execute') then
    raise exception '572: anon can execute a 225 helper';
  end if;
  raise notice '572 post-apply check: OK';
end $$;
