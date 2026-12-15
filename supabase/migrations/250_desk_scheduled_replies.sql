-- Migration 250: Desk inbox "Schedule send" for Reply and Forward (task 628)
--
-- What it does
--  1. desk_scheduled_replies: one row per scheduled Reply/Forward. inbox_id -> inbox(id) ON DELETE CASCADE, created_by -> profiles(id),
--     mode ('reply'|'forward'), body_html (the reply body, or the forward's note), to/cc/bcc text[], forward_message_id (null = whole thread),
--     expected_attachments (a forward's attachment floor at scheduling time: fewer at send time = one was removed, nothing is sent),
--     send_at (UTC), version (bumped on every edit; a stale QStash delivery of an older version is ignored), status
--     (scheduled|sending|sent|cancelled|failed), error, sent_message_id, qstash_message_id, claimed_at, created_at, updated_at.
--  2. RLS (helpers only, never inline role logic): select / insert / update need my_permission('desk.reply') <> 'none' (the same key the Send routes
--     read through deskCan); insert also needs created_by = auth.uid() and status = 'scheduled'. RESTRICTIVE policies hide rows of test tickets from
--     everyone except Test Users (is_test_inbox() and get_my_is_test_user(), as migration 215 does for inbox_messages). No delete policy and no
--     delete grant: Cancel is status = 'cancelled'. anon gets nothing.
--  3. A BEFORE UPDATE guard trigger for session writers (authenticated/anon; the service role, i.e. the delivery code, is unrestricted): created_by,
--     inbox_id, mode, forward_message_id, expected_attachments, sent_message_id and claimed_at never change; a session may only keep a row 'scheduled' (an edit, author only, and only while
--     scheduled) or move it scheduled|failed -> cancelled (anyone with desk.reply: Cancel); sending / sent / failed are written only by delivery.
--     The trigger function is SECURITY INVOKER, so no revoke/grant pair is needed (task 564 rule covers definer helpers only).
--  4. pg_cron job `desk-scheduled-replies`, every 5 minutes ('*/5 * * * *'): the fallback that sends overdue rows when QStash is unconfigured or a
--     delivery never arrived. URL and secret come from Supabase Vault at run time (`app_base_url`, `cron_secret_key`); nothing is hardcoded.
--     GUARDED like 238: if pg_cron or the Vault secrets are missing this step is SKIPPED with a NOTICE (the migration never aborts on it). After
--     applying, check `select jobname, schedule from cron.job where jobname = 'desk-scheduled-replies';` (a skipped schedule is otherwise silent).
--  Code degrades until this is applied: the routes answer 409 not_migrated, the composer's Schedule button reports it, the cron route reports
--  migrated:false. Exact-time delivery needs QSTASH_TOKEN + NEXT_PUBLIC_APP_URL (+ the signing keys for the callback); without them the cron sends it.
-- Needs 147 (inbox, inbox_messages), 196 (my_permission), 211 (desk RLS), 215 (is_test_inbox, get_my_is_test_user). WRITTEN, NOT APPLIED.
-- Rollback: supabase/rollbacks/250_down.sql (drops the table, its policies and trigger, and the cron job; scheduled rows are lost, sent mail is not).

begin;

do $$
begin
  if to_regclass('public.inbox') is null or to_regclass('public.inbox_messages') is null then
    raise exception 'Migration 250 needs the Desk inbox (migration 147)';
  end if;
  if to_regprocedure('public.my_permission(text)') is null then
    raise exception 'Migration 250 needs my_permission() (migration 196)';
  end if;
  if to_regprocedure('public.is_test_inbox(uuid)') is null or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 250 needs is_test_inbox() / get_my_is_test_user() (migrations 181, 215)';
  end if;
end $$;

-- ── 1. Table ──────────────────────────────────────────────────────────────────
create table if not exists public.desk_scheduled_replies (
  id                   uuid primary key default gen_random_uuid(),
  inbox_id             uuid not null references public.inbox (id) on delete cascade,
  created_by           uuid not null references public.profiles (id),
  mode                 text not null check (mode in ('reply', 'forward')),
  body_html            text not null,
  to_emails            text[] not null default '{}',
  cc_emails            text[] not null default '{}',
  bcc_emails           text[] not null default '{}',
  forward_message_id   uuid,
  expected_attachments int check (expected_attachments is null or expected_attachments >= 0),
  send_at              timestamptz not null,
  version              int not null default 1,
  status               text not null default 'scheduled' check (status in ('scheduled', 'sending', 'sent', 'cancelled', 'failed')),
  error                text,
  sent_message_id      uuid references public.inbox_messages (id) on delete set null,
  qstash_message_id    text,
  claimed_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (mode = 'forward' or forward_message_id is null)
);
create index if not exists desk_scheduled_replies_due_idx on public.desk_scheduled_replies (send_at) where status in ('scheduled', 'sending');
create index if not exists desk_scheduled_replies_inbox_idx on public.desk_scheduled_replies (inbox_id, created_at desc);

-- ── 2. RLS ────────────────────────────────────────────────────────────────────
alter table public.desk_scheduled_replies enable row level security;
revoke all on public.desk_scheduled_replies from anon, authenticated;
grant select, insert, update on public.desk_scheduled_replies to authenticated;
grant all on public.desk_scheduled_replies to service_role;

drop policy if exists desk_scheduled_replies_read on public.desk_scheduled_replies;
create policy desk_scheduled_replies_read on public.desk_scheduled_replies for select to authenticated
  using ((select my_permission('desk.reply')) <> 'none');

drop policy if exists desk_scheduled_replies_insert on public.desk_scheduled_replies;
create policy desk_scheduled_replies_insert on public.desk_scheduled_replies for insert to authenticated
  with check ((select my_permission('desk.reply')) <> 'none' and created_by = (select auth.uid()) and status = 'scheduled');

drop policy if exists desk_scheduled_replies_update on public.desk_scheduled_replies;
create policy desk_scheduled_replies_update on public.desk_scheduled_replies for update to authenticated
  using ((select my_permission('desk.reply')) <> 'none')
  with check ((select my_permission('desk.reply')) <> 'none');

-- Test tickets stay with Test Users (restrictive, so they AND with the policies above).
drop policy if exists desk_scheduled_replies_test_hidden on public.desk_scheduled_replies;
create policy desk_scheduled_replies_test_hidden on public.desk_scheduled_replies as restrictive for all to authenticated
  using (not is_test_inbox(inbox_id) or get_my_is_test_user())
  with check (not is_test_inbox(inbox_id) or get_my_is_test_user());

-- ── 3. Guard trigger (session writers only) ───────────────────────────────────
create or replace function public.desk_scheduled_replies_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new; -- the service role (delivery) and the owner (SQL editor) are unrestricted
  end if;
  if new.created_by is distinct from old.created_by or new.inbox_id is distinct from old.inbox_id or new.mode is distinct from old.mode
     or new.sent_message_id is distinct from old.sent_message_id or new.claimed_at is distinct from old.claimed_at
     or new.forward_message_id is distinct from old.forward_message_id or new.expected_attachments is distinct from old.expected_attachments then
    raise exception 'desk_scheduled_replies: created_by, inbox_id, mode, forward_message_id, expected_attachments, sent_message_id and claimed_at are not editable' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if not (new.status = 'cancelled' and old.status in ('scheduled', 'failed')) then
      raise exception 'desk_scheduled_replies: only delivery sets sending / sent / failed; a session may only cancel' using errcode = '42501';
    end if;
  elsif old.status <> 'scheduled' and (
      new.body_html is distinct from old.body_html or new.to_emails is distinct from old.to_emails or new.cc_emails is distinct from old.cc_emails
      or new.bcc_emails is distinct from old.bcc_emails or new.send_at is distinct from old.send_at or new.version is distinct from old.version) then
    raise exception 'desk_scheduled_replies: a message that is no longer scheduled cannot be edited' using errcode = '42501';
  elsif new.status = 'scheduled' and old.status = 'scheduled' and (
      new.body_html is distinct from old.body_html or new.to_emails is distinct from old.to_emails or new.cc_emails is distinct from old.cc_emails
      or new.bcc_emails is distinct from old.bcc_emails or new.send_at is distinct from old.send_at or new.version is distinct from old.version)
      and old.created_by is distinct from auth.uid() then
    raise exception 'desk_scheduled_replies: only the author can edit a scheduled message' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists desk_scheduled_replies_guard on public.desk_scheduled_replies;
create trigger desk_scheduled_replies_guard before update on public.desk_scheduled_replies
  for each row execute function public.desk_scheduled_replies_guard();

-- ── 4. Cron (guarded: never aborts) ───────────────────────────────────────────
do $$
declare
  cmd text := $cmd$
    select net.http_post(
      url     := (select decrypted_secret from vault.decrypted_secrets where name = 'app_base_url') || '/api/cron/desk-scheduled-replies',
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
    raise notice 'Migration 250: pg_cron is not installed; desk-scheduled-replies NOT scheduled (schedule it once pg_cron is available).';
    return;
  end if;
  if to_regclass('vault.decrypted_secrets') is not null then
    execute $q$select exists (select 1 from vault.decrypted_secrets where name = 'app_base_url')
                  and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret_key')$q$ into has_secrets;
  end if;
  if not has_secrets then
    raise notice 'Migration 250: Vault secrets app_base_url / cron_secret_key missing; desk-scheduled-replies NOT scheduled.';
    return;
  end if;
  if exists (select 1 from cron.job where jobname = 'desk-scheduled-replies') then
    perform cron.alter_job((select jobid from cron.job where jobname = 'desk-scheduled-replies'), schedule := '*/5 * * * *', command := cmd);
  else
    perform cron.schedule('desk-scheduled-replies', '*/5 * * * *', cmd);
  end if;
end $$;

commit;
