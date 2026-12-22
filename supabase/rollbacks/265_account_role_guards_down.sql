-- Rollback of migration 265 (account role guards, task 668).
-- WARNING: this REOPENS the holes it closed: new accounts take the role from the sign-up data, signed-in users can change their own role, customer, department
-- and OTP lockout, admin sessions can delete and re-insert profiles, and anon can call force_logout_all_except / sync_inbox_ticket_number_sequence. Use it only to undo a regression, then fix forward.
-- The handle_new_user() body below is the production body as of 2026-12-22.
begin;

create or replace function public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profiles (id, full_name, avatar_url, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    new.raw_user_meta_data->>'avatar_url',
    coalesce(new.raw_user_meta_data->>'role', 'client')
  )
  on conflict (id) do nothing;
  return new;
end;
$function$;

drop trigger if exists profiles_guard_account_columns on public.profiles;
drop function if exists public.guard_profiles_account_columns();

grant execute on function public.force_logout_all_except(uuid) to public, anon, authenticated, service_role;
grant execute on function public.sync_inbox_ticket_number_sequence() to public, anon, authenticated, service_role;

commit;
