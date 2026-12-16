-- Migration 256: Settings › AI reply (task 631)
--
-- What it does
--  1. desk_reply_settings: a singleton (id boolean primary key, same shape as 245's ticket_check_settings) with the admin settings for Desk "Suggest reply" (629):
--       enabled (true), house_rules (text, up to 1000 chars, empty), use_kb (true), use_past_replies (true), past_reply_days (90, 7-365),
--       draft_length ('short' | 'medium' | 'long', default 'medium'), updated_by, updated_at. One row is seeded with the defaults = today's behaviour.
--  2. RLS: admin and super_admin read and update (get_my_role()); staff whose desk.suggest_reply permission is not 'none' (my_permission(), 196) read only,
--     because Suggest reply reads the row with the caller's session. A client (or a caller with no role) never reads it, even if role_permissions granted the key. No insert/delete policy; nothing for clients or anon.
--  No SECURITY DEFINER function, so no revoke/grant pair is needed. Needs 196 (my_permission, role_permissions) and get_my_role(); 254 is the layer this configures
--  but is not required to apply this. Code degrades until this is applied: the settings read gets 42P01 and Suggest reply keeps today's defaults; the Settings
--  section shows "Needs migration 256". APPLIED in production 2026-12-16.
--
-- ─── Rollback (verbatim; also supabase/rollbacks/256_down.sql) ────────────────
-- drop table if exists public.desk_reply_settings;
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.my_permission(text)') is null or to_regclass('public.profiles') is null then
    raise exception 'Migration 256 needs profiles, get_my_role() and my_permission() (migration 196)';
  end if;
end $$;

create table if not exists public.desk_reply_settings (
  id               boolean primary key default true check (id),
  enabled          boolean not null default true,
  house_rules      text not null default '' check (char_length(house_rules) <= 1000),
  use_kb           boolean not null default true,
  use_past_replies boolean not null default true,
  past_reply_days  integer not null default 90 check (past_reply_days between 7 and 365),
  draft_length     text not null default 'medium' check (draft_length in ('short', 'medium', 'long')),
  updated_by       uuid references public.profiles(id) on delete set null,
  updated_at       timestamptz not null default now()
);
insert into public.desk_reply_settings (id) values (true) on conflict (id) do nothing;

alter table public.desk_reply_settings enable row level security;
revoke all on public.desk_reply_settings from public, anon, authenticated;
grant select, update on public.desk_reply_settings to authenticated;
grant all on public.desk_reply_settings to service_role;

drop policy if exists desk_reply_settings_read on public.desk_reply_settings;
create policy desk_reply_settings_read on public.desk_reply_settings for select to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin')
         or (coalesce((select get_my_role()), 'client') <> 'client' and (select my_permission('desk.suggest_reply')) <> 'none'));
drop policy if exists desk_reply_settings_admin_update on public.desk_reply_settings;
create policy desk_reply_settings_admin_update on public.desk_reply_settings for update to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin'))
  with check ((select get_my_role()) in ('admin', 'super_admin'));

commit;
