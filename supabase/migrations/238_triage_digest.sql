-- Migration 238: AI triage daily review digest (task 603)
--
-- What it does
--  1. desk_triage_settings.last_digest_at: when the last digest was claimed. The route claims a run with one conditional update (null, or
--     before today's 00:00 Asia/Manila), so a retry or a second call never sends twice; the digest covers "since the last digest", capped at
--     3 days (a Monday digest covers the weekend).
--  2. pg_cron job `desk-triage-digest`, Mon-Fri 08:00 Asia/Manila = 00:00 UTC Mon-Fri ('0 0 * * 1-5'), after the 07:00 escalation run.
--     URL and secret come from Supabase Vault at run time (`app_base_url`, `cron_secret_key`, migration 171), same command as 236 / script 524;
--     nothing is hardcoded. GUARDED: if pg_cron or the Vault secrets are missing this step is SKIPPED with a NOTICE (the migration never
--     aborts on it). After applying, check `select jobname, schedule from cron.job where jobname = 'desk-triage-digest';` — a skipped
--     schedule is otherwise silent.
--  No RLS change: the column sits on 235's singleton (staff read, admin update); the route writes it with the service role.
--  Code degrades until this is applied: the route reads last_digest_at, gets 42703 and sends nothing.
-- Needs 235 (desk_triage_settings). WRITTEN, NOT APPLIED.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- do $$ begin if to_regclass('cron.job') is not null then if exists (select 1 from cron.job where jobname = 'desk-triage-digest') then perform cron.unschedule('desk-triage-digest'); end if; end if; end $$;
-- alter table public.desk_triage_settings drop column if exists last_digest_at;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regclass('public.desk_triage_settings') is null then
    raise exception 'Migration 238 needs desk_triage_settings (migration 235)';
  end if;
end $$;

-- ── 1. Marker ─────────────────────────────────────────────────────────────────
alter table public.desk_triage_settings add column if not exists last_digest_at timestamptz;

-- ── 2. Cron (guarded: never aborts) ───────────────────────────────────────────
do $$
declare
  cmd text := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/desk-triage-digest',
      body    := '{}'::jsonb,
      headers := jsonb_build_object(
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_key'),
        'content-type', 'application/json'
      )
    )
  $cmd$;
  has_secrets boolean := false;
begin
  if to_regclass('cron.job') is null then
    raise notice 'Migration 238: pg_cron is not installed; desk-triage-digest NOT scheduled (schedule it once pg_cron is available).';
    return;
  end if;
  if to_regclass('vault.decrypted_secrets') is not null then
    execute $q$select exists (select 1 from vault.decrypted_secrets where name = 'app_base_url')
                  and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret_key')$q$ into has_secrets;
  end if;
  if not has_secrets then
    raise notice 'Migration 238: Vault secrets app_base_url / cron_secret_key missing; desk-triage-digest NOT scheduled.';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'desk-triage-digest') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'desk-triage-digest'), schedule := '0 0 * * 1-5', command := cmd);
  else
    perform cron.schedule('desk-triage-digest', '0 0 * * 1-5', cmd);
  end if;
end $$;

commit;
