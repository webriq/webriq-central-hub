-- Task 553 — S4/S5 hardening (codebase review 2026-12).
-- S4: kb_entries, kb_corrections, task_logs (migration 027) were never put behind RLS by a migration and
--     kept the default anon/authenticated grants. All app access is server-side via service_role.
-- S5: the 4 KB storage policies (migration 016) check public.hub_users inline (role there is display-cased, so
--     they never matched) and no client touches the kb bucket — all KB storage goes through adminClient.
-- Idempotent; safe on a bare database. Written, not applied.

begin;

-- S5: drop the dead hub_users-based policies. Storage RLS is then default-deny for anon/authenticated;
-- service_role bypasses RLS, so server-side KB uploads/reads/lint are unaffected.
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists "kb_global_upload" on storage.objects;
    drop policy if exists "kb_customer_upload_pm" on storage.objects;
    drop policy if exists "kb_customer_upload_dev" on storage.objects;
    drop policy if exists "kb_read_all" on storage.objects;
  end if;
end $$;

-- S4: RLS on (defence in depth; no-op in prod, correct for a rebuild) and no API-role grants.
do $$
declare
  t text;
  r text;
begin
  foreach t in array array['kb_entries', 'kb_corrections', 'task_logs'] loop
    if to_regclass('public.' || t) is null then
      continue;
    end if;
    execute format('alter table public.%I enable row level security', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke all on public.%I from %I', t, r);
      end if;
    end loop;
  end loop;
end $$;

commit;
