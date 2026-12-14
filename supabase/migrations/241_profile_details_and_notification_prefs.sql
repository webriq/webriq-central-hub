-- 241_profile_details_and_notification_prefs.sql  (task 662 — written, not applied)
--
--   * profile_private_details  — a user's own contact details (mobile, contact email, birthdate,
--                                address). Readable by the user and HR managers only (D2), never PMs.
--                                Birthdate-not-in-future is checked in the API (a check constraint
--                                can't use current_date).
--   Per-type push mutes reuse the existing public.notification_preferences (migration 025, own-row
--   RLS from 026, unused until now): only its `push` column is read/written. Nothing to create here.

-- ─── Private contact details ─────────────────────────────────────────────────
create table if not exists public.profile_private_details (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  mobile_phone text check (char_length(mobile_phone) <= 20),
  secondary_email text check (char_length(secondary_email) <= 254),
  birthdate date check (birthdate >= '1900-01-01'),
  address text check (char_length(address) <= 500),
  updated_at timestamptz not null default now()
);

alter table public.profile_private_details enable row level security;

drop policy if exists "profile_details_own_read" on public.profile_private_details;
create policy "profile_details_own_read" on public.profile_private_details for select to authenticated
  using (profile_id = auth.uid());
drop policy if exists "profile_details_own_insert" on public.profile_private_details;
create policy "profile_details_own_insert" on public.profile_private_details for insert to authenticated
  with check (profile_id = auth.uid() and get_my_role() <> 'client');
drop policy if exists "profile_details_own_update" on public.profile_private_details;
create policy "profile_details_own_update" on public.profile_private_details for update to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());
drop policy if exists "profile_details_hr_read" on public.profile_private_details;
create policy "profile_details_hr_read" on public.profile_private_details for select to authenticated
  using (get_my_role() in ('super_admin', 'admin', 'hr'));

grant select, insert, update on public.profile_private_details to authenticated;
grant all on public.profile_private_details to service_role;
