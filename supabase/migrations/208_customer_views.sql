-- Migration 208 (renumbered from 196 at the merge with main): per-user customer access tracking (task 535)
--
-- Backs the Projects › By customer panel's "Recent" group, together with project_views (156).
-- One row per (user, customer): when the user last picked the customer in the panel and how many
-- times. Keyed by the text customer_id (WRQ-CLIENT-XXXX), the cross-system key — never a UUID.
-- Strictly per-user — RLS only ever exposes a user's own rows; there is no cross-user read.
--
-- Written, not applied — apply manually (Notes-migration convention). The recorder route and the
-- Recent loader degrade to a no-op / project_views-only until this lands.

create table if not exists public.customer_views (
  user_id          uuid        not null references auth.users(id) on delete cascade,
  customer_id      text        not null references public.customers(customer_id) on delete cascade,
  last_accessed_at timestamptz not null default now(),
  access_count     integer     not null default 1,
  primary key (user_id, customer_id)
);

create index if not exists customer_views_user_recent_idx
  on public.customer_views (user_id, last_accessed_at desc);

alter table public.customer_views enable row level security;

drop policy if exists "customer_views_own_select" on public.customer_views;
create policy "customer_views_own_select"
  on public.customer_views for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "customer_views_own_insert" on public.customer_views;
create policy "customer_views_own_insert"
  on public.customer_views for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "customer_views_own_update" on public.customer_views;
create policy "customer_views_own_update"
  on public.customer_views for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Upsert helper. SECURITY INVOKER so the policies above still apply: a caller can only ever
-- write their own row. Called from POST /api/v2/customers/[customerId]/view.
create or replace function public.record_customer_view(p_customer_id text)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into public.customer_views (user_id, customer_id)
  values (auth.uid(), p_customer_id)
  on conflict (user_id, customer_id)
  do update set last_accessed_at = now(),
                access_count     = public.customer_views.access_count + 1;
$$;

grant execute on function public.record_customer_view(text) to authenticated;
