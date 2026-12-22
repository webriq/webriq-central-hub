-- Migration 265: account role guards (task 668; security backlog items 1-3)
--
-- What it does
--  1. handle_new_user(): the profile a new auth user gets is ALWAYS role 'client'. Until now it copied raw_user_meta_data->>'role', and a visitor chooses that value
--     in the sign-up call. Everything else it does is unchanged (full_name / avatar_url from the sign-up data, on conflict do nothing). It never wrote customer_id
--     or is_test_user, and still does not. The account-create paths that need staff roles already write the role afterwards with the service role
--     (inviteUser, api/admin/hub-users/invite, api/v2/users/[userId]); the others (zoho-import/users, helpdesk client-users) want 'client' anyway.
--  2. profiles: a BEFORE INSERT OR UPDATE OR DELETE trigger refuses, when current_user is anon or authenticated (error 42501), every INSERT and DELETE, and an UPDATE
--     that changes id, role, customer_id, department_id, otp_failed_attempts, otp_locked_until or is_test_user. profiles_update_own (026) has no column limit and `authenticated` holds UPDATE on every column, so any
--     signed-in user could set their own role to super_admin. SECURITY INVOKER, so current_user is the request role (PostgREST sets it); the service role, the SQL
--     editor and SECURITY DEFINER functions are not refused. is_test_user is already guarded by profiles_guard_is_test_user (181, which reads the JWT claim);
--     it is repeated here so that the one trigger lists every column a user must not set. Left editable on purpose: full_name, avatar_url, updated_at.
--     (created_at is not guarded: nothing reads it for access.) This also stops an admin's *browser* session from changing another user's role or department:
--     those writes already go through the server (adminClient) in this code base, see task doc.
--     INSERT and DELETE are refused too: profiles_admin_write (FOR ALL, admin / super_admin) would otherwise let an admin SESSION delete a profile and insert it again with any
--     role, customer_id or is_test_user, skipping the column checks (and the delete cascades to the user's data). Profiles are created by handle_new_user() (SECURITY
--     DEFINER) or the service role, and removed by the auth.users cascade or the service role; the FK actions (customers ON DELETE SET NULL / ON UPDATE CASCADE) run as the
--     table owner and pass. The policies are left as they are.
--  3. force_logout_all_except(uuid) and sync_inbox_ticket_number_sequence() were executable by anon and authenticated (default privileges). The first deletes every
--     other user's sessions; both are SECURITY DEFINER. Execute is now service_role only; their callers (api/auth/force-logout, cron email-poll, desk-tickets-import)
--     use adminClient.
--  Checked, no change needed: the on_auth_user_updated trigger (handle_new_hub_user(), 008) runs when a user edits their own user_metadata. It never reads a role from
--  the metadata: hub_users.role is NULL on creation and the conflict branch only fills blank name / external_id fields. hub_users has RLS on and no policy, so a
--  session cannot read or write it.
--
-- Grants: the new guard function is SECURITY INVOKER and returns trigger; execute is still revoked from public, anon and authenticated (a trigger needs no EXECUTE at
-- fire time) and granted to service_role. handle_new_user() keeps its existing grants.
-- Idempotent (create or replace, drop trigger if exists). No data is changed. WRITTEN, NOT APPLIED.
--
-- ─── Rollback: supabase/rollbacks/265_account_role_guards_down.sql (it REOPENS all three holes; use only to undo a regression) ───

begin;

-- ─── 1. handle_new_user(): always client ─────────────────────────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path to 'public'
as $$
begin
  -- The role is fixed. Never read it, or customer_id / is_test_user, from raw_user_meta_data: a visitor controls that
  -- (sign-up data, supabase.auth.updateUser). Staff roles are set afterwards by the server with the service role.
  insert into public.profiles (id, full_name, avatar_url, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url',
    'client'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ─── 2. profiles: account columns are server-only ────────────────────────────
create or replace function public.guard_profiles_account_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_col text;
begin
  -- SECURITY INVOKER: current_user is the request role (anon / authenticated under PostgREST). The service role, postgres and SECURITY DEFINER callers pass.
  if current_user in ('anon', 'authenticated') then
    if tg_op = 'INSERT' or tg_op = 'DELETE' then
      raise exception 'profiles can only be % by the server', case when tg_op = 'INSERT' then 'created' else 'deleted' end using errcode = '42501';
    end if;
    v_col := case
      when new.id            is distinct from old.id            then 'id'
      when new.role          is distinct from old.role          then 'role'
      when new.customer_id   is distinct from old.customer_id   then 'customer_id'
      when new.department_id is distinct from old.department_id then 'department_id'
      when new.otp_failed_attempts is distinct from old.otp_failed_attempts then 'otp_failed_attempts'
      when new.otp_locked_until    is distinct from old.otp_locked_until    then 'otp_locked_until'
      when new.is_test_user  is distinct from old.is_test_user  then 'is_test_user'
      else null
    end;
    if v_col is not null then
      raise exception 'profiles.% can only be changed by the server', v_col using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_profiles_account_columns() from public, anon, authenticated;
grant execute on function public.guard_profiles_account_columns() to service_role;

drop trigger if exists profiles_guard_account_columns on public.profiles;
create trigger profiles_guard_account_columns
  before insert or update or delete on public.profiles
  for each row execute function public.guard_profiles_account_columns();

-- ─── 3. server-only SECURITY DEFINER functions ──────────────────────────────
revoke all on function public.force_logout_all_except(uuid) from public, anon, authenticated;
grant execute on function public.force_logout_all_except(uuid) to service_role;

revoke all on function public.sync_inbox_ticket_number_sequence() from public, anon, authenticated;
grant execute on function public.sync_inbox_ticket_number_sequence() to service_role;

commit;
