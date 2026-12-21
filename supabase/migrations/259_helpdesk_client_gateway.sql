-- Migration 259: WebriQ Helpdesk — client gateway data model, client RLS and client RPCs (task 666, PR 1)
-- Renumbered from 257 on 2026-12-17: allen-branch took 257 (257_sla_policy_versions.sql, task 638). Applied on tgjpky 2026-12-17
-- (history record moved 257 → 259 with `supabase migration repair`); every statement is idempotent.
--
-- What it does
--  1. Columns
--       tickets.client_visible (D2), request_type (N5), origin ('hub' | 'helpdesk' | 'inbox', D7; filled by a BEFORE INSERT
--       trigger when the writer leaves it null), client_review / client_review_at (D6), client_activity_at (D8)
--       ticket_comments.visibility ('internal' default | 'client', D1)
--  2. Tables (RLS on): helpdesk_users (who is a Helpdesk client of which customer, audit, email_updates D11),
--       helpdesk_tags (per customer, R4), ticket_tags, ticket_links (R5), helpdesk_reads (D8, per user "last seen").
--  3. Helpers (SECURITY DEFINER, revoke public/anon, grant authenticated/service_role — task 564 rule):
--       helpdesk_my_customer_id()  the caller's customer when they are an ACTIVE Helpdesk client (role client, customer set,
--                                  helpdesk_users row not removed), else null
--       my_helpdesk_project_ids()  that customer's projects (not deleted) — every client policy and RPC goes through it
--       helpdesk_client_label(status)  N2 client label (received | in_progress | review | done), immutable
--  4. Client READ policies (permissive, to authenticated): tickets (client_visible + own projects), ticket_comments
--       (visibility = 'client' on those tickets), attachments of those tickets ('issue') and comments ('comment'), ticket_tags,
--       ticket_links, helpdesk_tags (own customer), helpdesk_users (own row), helpdesk_reads (own rows).
--     Clients have NO direct write policy anywhere: every client write is one of the RPCs below.
--  5. Client isolation (RESTRICTIVE, `<table>_client_scope`): migration 181's `*_test_user_all` policies give a Test User full
--     access to all test data. A Helpdesk client of a test customer is a Test User (N7, so test-data RLS shows them their own
--     test requests), so without these they could read and change every test customer's projects, tasks and tickets. Each
--     restrictive policy is a no-op for any role but client; for a client it allows exactly what section 4 allows (or nothing)
--     and never a direct write. Tables: tickets, ticket_comments, customers, customer_products, projects, tasks, task_comments,
--     project_phases, project_deliverables, project_members, phase_members, customer_assets, customer_asset_folders.
--     (The app side of the same rule: getSettingsViewer() / asTestRole() never treat a client as a Test User.)
--  6. Client RPCs (SECURITY DEFINER; each re-checks the caller with helpdesk_my_customer_id(), the ticket's project with
--     my_helpdesk_project_ids() and client_visible; inputs length-checked; errors are short codes the API maps to copy):
--       helpdesk_my_projects(), helpdesk_create_request(...), helpdesk_add_comment(...), helpdesk_reopen(...), helpdesk_review(...),
--       helpdesk_create_tag(...), helpdesk_set_tags(...), helpdesk_mark_seen(...), helpdesk_set_email_updates(...),
--       helpdesk_my_contacts()
--     A "not yours / not visible" ticket raises `not_found` (P0002) so ids can't be probed (R2).
--     Status writes from these functions run as the function owner, so tickets_guard_update (216) lets them through and
--     217's status trigger logs them like any other status change. helpdesk_review never records a Team Performance outcome
--     (523): the exit from for_client_approval stays "missing" for the project owner PM (D6).
--  7. tickets_z_helpdesk_activity (BEFORE UPDATE OF status; the `z` makes it fire AFTER tickets_guard_update, which would
--     otherwise read the stamped column as a plain edit) and ticket_comments_helpdesk_activity (AFTER INSERT) set
--     tickets.client_activity_at when staff do something the client can see (D8).
--  8. handle_new_hub_user(): returns early for auth users whose app_metadata.account_type = 'client', so Helpdesk clients never
--     get a hub_users row (User Management, assignee pickers, digests). Body otherwise verbatim from migration 045.
--  9. Backfill (D2): open tickets filed from a Desk email, or created by a pm/admin/super_admin, become client_visible.
--     origin = 'inbox' for every ticket with source_inbox_id, else 'hub'. Closed tickets keep client_visible = false.
-- 10. Seed: role_permissions `helpdesk.manage_client_users` (pm = all; developer, marketing, hr, client = none) — N1.
--
-- Requires 026 (get_my_role, get_my_customer_id), 073 (project_members.is_owner), 147 (tickets / ticket_comments names),
-- 181 (is_test flags) and 196 (role_permissions + my_permission(): the staff policies follow helpdesk.manage_client_users).
-- WRITTEN, NOT APPLIED. Until it is applied the Helpdesk shows "not switched on yet" and the staff "Helpdesk users" section
-- explains the same; nothing else changes.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop trigger if exists tickets_z_helpdesk_activity on public.tickets;
-- drop trigger if exists tickets_helpdesk_origin on public.tickets;
-- drop trigger if exists ticket_comments_helpdesk_activity on public.ticket_comments;
-- drop function if exists public.tickets_helpdesk_activity(), public.tickets_helpdesk_origin(), public.ticket_comments_helpdesk_activity();
-- drop function if exists public.helpdesk_my_projects(), public.helpdesk_create_request(uuid, text, text, text, boolean, uuid[], jsonb),
--   public.helpdesk_add_comment(uuid, text, jsonb), public.helpdesk_reopen(uuid, text), public.helpdesk_review(uuid, text, text),
--   public.helpdesk_create_tag(text), public.helpdesk_set_tags(uuid, uuid[]), public.helpdesk_mark_seen(uuid),
--   public.helpdesk_set_email_updates(boolean), public.helpdesk_my_contacts(), public.helpdesk_insert_links(uuid, uuid, jsonb, uuid),
--   public.helpdesk_client_ticket(uuid), public.helpdesk_insert_client_comment(uuid, text), public.helpdesk_text_to_html(text), public.helpdesk_rls_applied();
-- do $$ declare t text; begin
--   foreach t in array array['tickets','ticket_comments','customers','customer_products','projects','tasks','task_comments','project_phases',
--     'project_deliverables','project_members','phase_members','customer_assets','customer_asset_folders'] loop
--     if to_regclass('public.' || t) is not null then execute format('drop policy if exists %I on public.%I', t || '_client_scope', t); end if;
--   end loop; end $$;
-- drop policy if exists tickets_helpdesk_read on public.tickets;
-- drop policy if exists ticket_comments_helpdesk_read on public.ticket_comments;
-- drop policy if exists attachments_helpdesk_read on public.attachments;
-- drop table if exists public.helpdesk_reads, public.ticket_links, public.ticket_tags, public.helpdesk_tags, public.helpdesk_users;
-- drop function if exists public.my_helpdesk_project_ids(), public.helpdesk_my_customer_id(), public.helpdesk_client_label(text);
-- alter table public.tickets drop column if exists client_visible, drop column if exists request_type, drop column if exists origin,
--   drop column if exists client_review, drop column if exists client_review_at, drop column if exists client_activity_at;
-- alter table public.ticket_comments drop column if exists visibility;
-- delete from public.role_permissions where action = 'helpdesk.manage_client_users';
-- (handle_new_hub_user: re-run the function body from 045_fix_triggers_first_last_name.sql.)
-- ────────────────────────────────────────────────────────────────────────────

begin;

do $$
begin
  if to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.get_my_customer_id()') is null then
    raise exception 'Migration 259 needs get_my_role() / get_my_customer_id() (026)';
  end if;
  if to_regclass('public.tickets') is null or to_regclass('public.ticket_comments') is null or to_regclass('public.attachments') is null then
    raise exception 'Migration 259 needs tickets / ticket_comments (147) and attachments';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'project_members' and column_name = 'is_owner') then
    raise exception 'Migration 259 needs project_members.is_owner (073)';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'customers' and column_name = 'is_test')
     or to_regprocedure('public.get_my_is_test_user()') is null then
    raise exception 'Migration 259 needs the test-data flags (181)';
  end if;
  if to_regprocedure('public.my_permission(text)') is null or to_regclass('public.role_permissions') is null then
    raise exception 'Migration 259 needs role_permissions / my_permission() (196)';
  end if;
end $$;

-- ── 1. Columns ────────────────────────────────────────────────────────────────
alter table public.tickets
  add column if not exists client_visible     boolean not null default false,
  add column if not exists request_type       text check (request_type in ('support', 'development', 'change')),
  add column if not exists origin             text check (origin in ('hub', 'helpdesk', 'inbox')),
  add column if not exists client_review      text check (client_review in ('approved', 'changes')),
  add column if not exists client_review_at   timestamptz,
  add column if not exists client_activity_at timestamptz;

alter table public.ticket_comments
  add column if not exists visibility text not null default 'internal' check (visibility in ('internal', 'client'));

-- ── 2. Tables ─────────────────────────────────────────────────────────────────
create table if not exists public.helpdesk_users (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  customer_id   text not null references public.customers (customer_id) on delete cascade,
  email         text not null check (email = lower(btrim(email)) and position('@' in email) > 1),
  added_by      uuid references auth.users (id) on delete set null,
  added_at      timestamptz not null default now(),
  joined_at     timestamptz,                       -- first password set from the invite
  removed_at    timestamptz,
  removed_by    uuid references auth.users (id) on delete set null,
  email_updates boolean not null default true      -- D11; invites and sign-in codes ignore it
);
create unique index if not exists helpdesk_users_email_uq on public.helpdesk_users (email);
create index if not exists helpdesk_users_customer_idx on public.helpdesk_users (customer_id);

create table if not exists public.helpdesk_tags (
  id          uuid primary key default gen_random_uuid(),
  customer_id text not null references public.customers (customer_id) on delete cascade,
  name        text not null check (name = btrim(name) and char_length(name) between 1 and 40),
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index if not exists helpdesk_tags_customer_name_uq on public.helpdesk_tags (customer_id, lower(name));

create table if not exists public.ticket_tags (
  ticket_id  uuid not null references public.tickets (id) on delete cascade,
  tag_id     uuid not null references public.helpdesk_tags (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (ticket_id, tag_id)
);
create index if not exists ticket_tags_tag_idx on public.ticket_tags (tag_id);

create table if not exists public.ticket_links (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.tickets (id) on delete cascade,
  comment_id uuid references public.ticket_comments (id) on delete cascade,
  url        text not null check (url ~* '^https?://[^\s]+$' and char_length(url) <= 2000),
  label      text check (label is null or char_length(label) between 1 and 120),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ticket_links_ticket_idx on public.ticket_links (ticket_id);

create table if not exists public.helpdesk_reads (
  user_id   uuid not null references auth.users (id) on delete cascade,
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  seen_at   timestamptz not null default now(),
  primary key (user_id, ticket_id)
);

alter table public.helpdesk_users enable row level security;
alter table public.helpdesk_tags  enable row level security;
alter table public.ticket_tags    enable row level security;
alter table public.ticket_links   enable row level security;
alter table public.helpdesk_reads enable row level security;

-- R8 indexes
create index if not exists tickets_helpdesk_list_idx on public.tickets (project_id, updated_at desc) where client_visible;
create index if not exists tickets_helpdesk_activity_idx on public.tickets (project_id, client_activity_at desc) where client_visible;
create index if not exists ticket_comments_client_idx on public.ticket_comments (ticket_id, created_at) where visibility = 'client';

-- ── 3. Helpers ────────────────────────────────────────────────────────────────
create or replace function public.helpdesk_my_customer_id()
returns text
language sql stable security definer
set search_path = public
as $$
  select p.customer_id
    from profiles p
    join helpdesk_users h on h.user_id = p.id and h.customer_id = p.customer_id and h.removed_at is null
   where p.id = auth.uid() and p.role = 'client' and p.customer_id is not null
$$;
revoke all on function public.helpdesk_my_customer_id() from public, anon;
grant execute on function public.helpdesk_my_customer_id() to authenticated, service_role;

create or replace function public.my_helpdesk_project_ids()
returns uuid[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(array_agg(pr.id), '{}'::uuid[])
    from projects pr
   where pr.customer_id = helpdesk_my_customer_id() and pr.status <> 'deleted'
$$;
revoke all on function public.my_helpdesk_project_ids() from public, anon;
grant execute on function public.my_helpdesk_project_ids() to authenticated, service_role;

-- N2. Mirrors src/lib/helpdesk/status.ts (the check script compares the two).
create or replace function public.helpdesk_client_label(p_status text)
returns text
language sql immutable
set search_path = public
as $$
  select case p_status
    when 'open' then 'received'
    when 'for_client_approval' then 'review'
    when 'closed' then 'done'
    else 'in_progress'
  end
$$;
revoke all on function public.helpdesk_client_label(text) from public, anon;
grant execute on function public.helpdesk_client_label(text) to authenticated, service_role;

-- Client text → the HTML the staff ticket/comment views render (escaped, line breaks kept).
create or replace function public.helpdesk_text_to_html(p_text text)
returns text
language sql immutable
set search_path = public
as $$
  select '<p>' || replace(replace(replace(replace(replace(btrim(p_text), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\r\n', E'\n'), E'\n', '<br>') || '</p>'
$$;
revoke all on function public.helpdesk_text_to_html(text) from public, anon;
grant execute on function public.helpdesk_text_to_html(text) to authenticated, service_role;

-- Marker the app probes (like <area>_rls_converted()).
create or replace function public.helpdesk_rls_applied()
returns boolean
language sql stable
as $$ select true $$;
revoke all on function public.helpdesk_rls_applied() from public, anon;
grant execute on function public.helpdesk_rls_applied() to authenticated, service_role;

-- ── 4. Client read policies ───────────────────────────────────────────────────
drop policy if exists tickets_helpdesk_read on public.tickets;
create policy tickets_helpdesk_read on public.tickets for select to authenticated
  using ((select get_my_role()) = 'client' and client_visible and project_id = any ((select my_helpdesk_project_ids())::uuid[]));

drop policy if exists ticket_comments_helpdesk_read on public.ticket_comments;
create policy ticket_comments_helpdesk_read on public.ticket_comments for select to authenticated
  using ((select get_my_role()) = 'client' and visibility = 'client'
         and exists (select 1 from tickets t
                      where t.id = ticket_comments.ticket_id and t.client_visible
                        and t.project_id = any ((select my_helpdesk_project_ids())::uuid[])));

drop policy if exists attachments_helpdesk_read on public.attachments;
create policy attachments_helpdesk_read on public.attachments for select to authenticated
  using ((select get_my_role()) = 'client' and (
    (entity_type = 'issue' and exists (select 1 from tickets t
        where t.id = attachments.entity_id and t.client_visible and t.project_id = any ((select my_helpdesk_project_ids())::uuid[])))
    or (entity_type = 'comment' and exists (select 1 from ticket_comments c join tickets t on t.id = c.ticket_id
        where c.id = attachments.entity_id and c.visibility = 'client' and t.client_visible
          and t.project_id = any ((select my_helpdesk_project_ids())::uuid[])))));

-- helpdesk_users: staff who manage customers read; a client reads only their own row. Writes: service role + RPC only.
drop policy if exists helpdesk_users_staff_read on public.helpdesk_users;
-- "Manager" = helpdesk.manage_client_users = 'all' (configurable, task 508; admin / super_admin always), or a Test User
-- on a test customer (they act as pm on test data, 181 D4) — the same rule as requireHelpdeskManager() in the app.
create policy helpdesk_users_staff_read on public.helpdesk_users for select to authenticated
  using (exists (select 1 from customers c where c.customer_id = helpdesk_users.customer_id
                  and ((select my_permission('helpdesk.manage_client_users')) = 'all'
                       or (c.is_test and (select get_my_is_test_user()) and (select get_my_role()) is distinct from 'client'))));
drop policy if exists helpdesk_users_own_read on public.helpdesk_users;
create policy helpdesk_users_own_read on public.helpdesk_users for select to authenticated
  using (user_id = auth.uid());

-- helpdesk_tags: staff read (the customer row must be visible, so test customers stay hidden — 181); managers (as above)
-- rename/delete; a client reads their own customer's tags and creates through the RPC.
drop policy if exists helpdesk_tags_staff_read on public.helpdesk_tags;
create policy helpdesk_tags_staff_read on public.helpdesk_tags for select to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin', 'pm', 'developer')
         and exists (select 1 from customers c where c.customer_id = helpdesk_tags.customer_id));
drop policy if exists helpdesk_tags_staff_write on public.helpdesk_tags;
create policy helpdesk_tags_staff_write on public.helpdesk_tags for all to authenticated
  using (exists (select 1 from customers c where c.customer_id = helpdesk_tags.customer_id
                  and ((select my_permission('helpdesk.manage_client_users')) = 'all'
                       or (c.is_test and (select get_my_is_test_user()) and (select get_my_role()) is distinct from 'client'))))
  with check (exists (select 1 from customers c where c.customer_id = helpdesk_tags.customer_id
                  and ((select my_permission('helpdesk.manage_client_users')) = 'all'
                       or (c.is_test and (select get_my_is_test_user()) and (select get_my_role()) is distinct from 'client'))));
drop policy if exists helpdesk_tags_client_read on public.helpdesk_tags;
create policy helpdesk_tags_client_read on public.helpdesk_tags for select to authenticated
  using ((select get_my_role()) = 'client' and customer_id = (select helpdesk_my_customer_id()));

-- ticket_tags / ticket_links: readable when the ticket is (the tickets policies decide, client or staff); staff write.
drop policy if exists ticket_tags_read on public.ticket_tags;
create policy ticket_tags_read on public.ticket_tags for select to authenticated
  using (exists (select 1 from tickets t where t.id = ticket_tags.ticket_id));
drop policy if exists ticket_tags_staff_write on public.ticket_tags;
create policy ticket_tags_staff_write on public.ticket_tags for all to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin', 'pm') and exists (select 1 from tickets t where t.id = ticket_tags.ticket_id))
  with check ((select get_my_role()) in ('admin', 'super_admin', 'pm') and exists (select 1 from tickets t where t.id = ticket_tags.ticket_id));

drop policy if exists ticket_links_read on public.ticket_links;
create policy ticket_links_read on public.ticket_links for select to authenticated
  using (exists (select 1 from tickets t where t.id = ticket_links.ticket_id)
         and (comment_id is null or exists (select 1 from ticket_comments c where c.id = ticket_links.comment_id)));
drop policy if exists ticket_links_staff_write on public.ticket_links;
create policy ticket_links_staff_write on public.ticket_links for all to authenticated
  using ((select get_my_role()) in ('admin', 'super_admin', 'pm', 'developer') and exists (select 1 from tickets t where t.id = ticket_links.ticket_id))
  with check ((select get_my_role()) in ('admin', 'super_admin', 'pm', 'developer') and exists (select 1 from tickets t where t.id = ticket_links.ticket_id));

drop policy if exists helpdesk_reads_own on public.helpdesk_reads;
create policy helpdesk_reads_own on public.helpdesk_reads for select to authenticated
  using (user_id = auth.uid());

-- ── 5. Client isolation (restrictive) ─────────────────────────────────────────
drop policy if exists tickets_client_scope on public.tickets;
create policy tickets_client_scope on public.tickets as restrictive for all to authenticated
  using ((select get_my_role()) is distinct from 'client'
         or (client_visible and project_id = any ((select my_helpdesk_project_ids())::uuid[])))
  with check ((select get_my_role()) is distinct from 'client');

drop policy if exists ticket_comments_client_scope on public.ticket_comments;
create policy ticket_comments_client_scope on public.ticket_comments as restrictive for all to authenticated
  using ((select get_my_role()) is distinct from 'client'
         or (visibility = 'client' and exists (select 1 from tickets t
              where t.id = ticket_comments.ticket_id and t.client_visible and t.project_id = any ((select my_helpdesk_project_ids())::uuid[]))))
  with check ((select get_my_role()) is distinct from 'client');

-- customers / customer_products: a client keeps reading only their own customer (026/084/085), never writes.
drop policy if exists customers_client_scope on public.customers;
create policy customers_client_scope on public.customers as restrictive for all to authenticated
  using ((select get_my_role()) is distinct from 'client' or customer_id = (select get_my_customer_id()))
  with check ((select get_my_role()) is distinct from 'client');

do $$
begin
  if to_regclass('public.customer_products') is not null then
    execute 'drop policy if exists customer_products_client_scope on public.customer_products';
    execute $p$create policy customer_products_client_scope on public.customer_products as restrictive for all to authenticated
      using ((select get_my_role()) is distinct from 'client' or customer_id = (select get_my_customer_id()))
      with check ((select get_my_role()) is distinct from 'client')$p$;
  end if;
end $$;

-- Everything else a Test User can reach: nothing for a client (the Helpdesk reads projects through helpdesk_my_projects()).
do $$
declare
  t text;
begin
  foreach t in array array['projects', 'tasks', 'task_comments', 'project_phases', 'project_deliverables', 'project_members',
                           'phase_members', 'customer_assets', 'customer_asset_folders'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', t || '_client_scope', t);
      execute format('create policy %I on public.%I as restrictive for all to authenticated '
                     'using ((select get_my_role()) is distinct from ''client'') '
                     'with check ((select get_my_role()) is distinct from ''client'')', t || '_client_scope', t);
    end if;
  end loop;
end $$;

-- ── 6. Client RPCs ────────────────────────────────────────────────────────────
-- The client's ticket row, or not_found. Internal building block of the write RPCs.
create or replace function public.helpdesk_client_ticket(p_ticket_id uuid)
returns public.tickets
language plpgsql stable security definer
set search_path = public
as $$
declare
  v_row tickets;
begin
  if helpdesk_my_customer_id() is null then
    raise exception 'not_a_helpdesk_client' using errcode = '42501';
  end if;
  select * into v_row from tickets
   where id = p_ticket_id and client_visible and project_id = any (my_helpdesk_project_ids());
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return v_row;
end $$;
revoke all on function public.helpdesk_client_ticket(uuid) from public, anon;
grant execute on function public.helpdesk_client_ticket(uuid) to authenticated, service_role;

-- Inserts up to 10 links ([{url, label?}]) for a ticket or one of its comments. Validates; raises invalid_link.
create or replace function public.helpdesk_insert_links(p_ticket_id uuid, p_comment_id uuid, p_links jsonb, p_by uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_link jsonb;
  v_url text;
  v_label text;
begin
  if p_links is null or jsonb_typeof(p_links) <> 'array' or jsonb_array_length(p_links) = 0 then
    return;
  end if;
  if jsonb_array_length(p_links) > 10 then
    raise exception 'too_many_links' using errcode = '22023';
  end if;
  for v_link in select * from jsonb_array_elements(p_links) loop
    v_url := btrim(coalesce(v_link ->> 'url', ''));
    v_label := nullif(btrim(coalesce(v_link ->> 'label', '')), '');
    if v_url !~* '^https?://[^\s]+$' or char_length(v_url) > 2000 or (v_label is not null and char_length(v_label) > 120) then
      raise exception 'invalid_link' using errcode = '22023';
    end if;
    insert into ticket_links (ticket_id, comment_id, url, label, created_by) values (p_ticket_id, p_comment_id, v_url, v_label, p_by);
  end loop;
end $$;
revoke all on function public.helpdesk_insert_links(uuid, uuid, jsonb, uuid) from public, anon;
grant execute on function public.helpdesk_insert_links(uuid, uuid, jsonb, uuid) to service_role;

create or replace function public.helpdesk_my_projects()
returns table (id uuid, name text, status text)
language sql stable security definer
set search_path = public
as $$
  select pr.id, pr.name, pr.status::text
    from projects pr
   where pr.id = any (my_helpdesk_project_ids())
   order by pr.name
$$;
revoke all on function public.helpdesk_my_projects() from public, anon;
grant execute on function public.helpdesk_my_projects() to authenticated, service_role;

create or replace function public.helpdesk_create_request(
  p_project_id uuid, p_title text, p_details text, p_request_type text, p_urgent boolean, p_tag_ids uuid[], p_links jsonb)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_customer text := helpdesk_my_customer_id();
  v_id uuid;
begin
  if v_customer is null then
    raise exception 'not_a_helpdesk_client' using errcode = '42501';
  end if;
  if p_project_id is null or not (p_project_id = any (my_helpdesk_project_ids())) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 200 then
    raise exception 'invalid_title' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_details, ''))) not between 1 and 20000 then
    raise exception 'invalid_details' using errcode = '22023';
  end if;
  if p_request_type is null or p_request_type not in ('support', 'development', 'change') then
    raise exception 'invalid_request_type' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_tag_ids), 0) > 20
     or exists (select 1 from unnest(coalesce(p_tag_ids, '{}'::uuid[])) as x(tag_id)
                 where not exists (select 1 from helpdesk_tags g where g.id = x.tag_id and g.customer_id = v_customer)) then
    raise exception 'invalid_tag' using errcode = '22023';
  end if;

  insert into tickets (project_id, title, description, status, severity, created_by, client_visible, origin, request_type)
  values (p_project_id, btrim(p_title), helpdesk_text_to_html(p_details), 'open', case when p_urgent then 'Major' else 'Minor' end,
          auth.uid(), true, 'helpdesk', p_request_type)
  returning id into v_id;

  insert into ticket_tags (ticket_id, tag_id, created_by)
  select v_id, x, auth.uid() from (select distinct unnest(coalesce(p_tag_ids, '{}'::uuid[])) as x) s;

  perform helpdesk_insert_links(v_id, null, p_links, auth.uid());
  -- The sender has seen their own request.
  insert into helpdesk_reads (user_id, ticket_id) values (auth.uid(), v_id);
  return v_id;
end $$;
revoke all on function public.helpdesk_create_request(uuid, text, text, text, boolean, uuid[], jsonb) from public, anon;
grant execute on function public.helpdesk_create_request(uuid, text, text, text, boolean, uuid[], jsonb) to authenticated, service_role;

-- Client comment (visibility 'client', author = the caller). Shared by add_comment, reopen and review.
create or replace function public.helpdesk_insert_client_comment(p_ticket_id uuid, p_html text)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into ticket_comments (ticket_id, author_id, author_name, author_email, body, visibility)
  select p_ticket_id, auth.uid(), p.full_name, u.email, p_html, 'client'
    from profiles p join auth.users u on u.id = p.id
   where p.id = auth.uid()
  returning id into v_id;
  update tickets set updated_at = now() where id = p_ticket_id;
  return v_id;
end $$;
revoke all on function public.helpdesk_insert_client_comment(uuid, text) from public, anon;
grant execute on function public.helpdesk_insert_client_comment(uuid, text) to service_role;

create or replace function public.helpdesk_add_comment(p_ticket_id uuid, p_body text, p_links jsonb)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_ticket tickets := helpdesk_client_ticket(p_ticket_id);
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 20000 then
    raise exception 'invalid_body' using errcode = '22023';
  end if;
  v_id := helpdesk_insert_client_comment(v_ticket.id, helpdesk_text_to_html(p_body));
  perform helpdesk_insert_links(v_ticket.id, v_id, p_links, auth.uid());
  insert into helpdesk_reads (user_id, ticket_id, seen_at) values (auth.uid(), v_ticket.id, now())
  on conflict (user_id, ticket_id) do update set seen_at = excluded.seen_at;
  return v_id;
end $$;
revoke all on function public.helpdesk_add_comment(uuid, text, jsonb) from public, anon;
grant execute on function public.helpdesk_add_comment(uuid, text, jsonb) to authenticated, service_role;

-- N3: only from closed; reason required; back to open.
create or replace function public.helpdesk_reopen(p_ticket_id uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_ticket tickets := helpdesk_client_ticket(p_ticket_id);
begin
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 2000 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- Lock and re-check: a staff change in between wins.
  perform 1 from tickets where id = v_ticket.id and status = 'closed' for update;
  if not found then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  update tickets set status = 'open', client_review = null, client_review_at = null, updated_at = now() where id = v_ticket.id;
  perform helpdesk_insert_client_comment(v_ticket.id, helpdesk_text_to_html('Reopened: ' || btrim(p_reason)));
end $$;
revoke all on function public.helpdesk_reopen(uuid, text) from public, anon;
grant execute on function public.helpdesk_reopen(uuid, text) to authenticated, service_role;

-- D6: approved → ready_to_merge, changes (note required) → in_progress. Only from for_client_approval.
create or replace function public.helpdesk_review(p_ticket_id uuid, p_outcome text, p_note text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_ticket tickets := helpdesk_client_ticket(p_ticket_id);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_outcome is null or p_outcome not in ('approved', 'changes') then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  if p_outcome = 'changes' and v_note is null then
    raise exception 'note_required' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 5000 then
    raise exception 'invalid_note' using errcode = '22023';
  end if;
  perform 1 from tickets where id = v_ticket.id and status = 'for_client_approval' for update;
  if not found then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  update tickets
     set status = case p_outcome when 'approved' then 'ready_to_merge' else 'in_progress' end,
         client_review = p_outcome, client_review_at = now(), updated_at = now()
   where id = v_ticket.id;
  perform helpdesk_insert_client_comment(v_ticket.id, helpdesk_text_to_html(
    case p_outcome when 'approved' then 'Approved.' || coalesce(E'\n' || v_note, '') else 'Changes requested: ' || v_note end));
end $$;
revoke all on function public.helpdesk_review(uuid, text, text) from public, anon;
grant execute on function public.helpdesk_review(uuid, text, text) to authenticated, service_role;

-- R4: trimmed, inner whitespace collapsed, 1–40 chars, ≤ 100 per customer. Same name (any case) → the existing tag.
create or replace function public.helpdesk_create_tag(p_name text)
returns uuid
language plpgsql security definer
set search_path = public
as $$
declare
  v_customer text := helpdesk_my_customer_id();
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_id uuid;
begin
  if v_customer is null then
    raise exception 'not_a_helpdesk_client' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 40 then
    raise exception 'invalid_tag_name' using errcode = '22023';
  end if;
  select id into v_id from helpdesk_tags where customer_id = v_customer and lower(name) = lower(v_name);
  if found then
    return v_id;
  end if;
  if (select count(*) from helpdesk_tags where customer_id = v_customer) >= 100 then
    raise exception 'too_many_tags' using errcode = '22023';
  end if;
  insert into helpdesk_tags (customer_id, name, created_by) values (v_customer, v_name, auth.uid())
  on conflict (customer_id, lower(name)) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from helpdesk_tags where customer_id = v_customer and lower(name) = lower(v_name);
  end if;
  return v_id;
end $$;
revoke all on function public.helpdesk_create_tag(text) from public, anon;
grant execute on function public.helpdesk_create_tag(text) to authenticated, service_role;

-- Replaces the ticket's tag set with p_tag_ids (all must be the caller's customer's tags).
create or replace function public.helpdesk_set_tags(p_ticket_id uuid, p_tag_ids uuid[])
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_ticket tickets := helpdesk_client_ticket(p_ticket_id);
  v_customer text := helpdesk_my_customer_id();
  v_ids uuid[] := coalesce(p_tag_ids, '{}'::uuid[]);
begin
  if cardinality(v_ids) > 20
     or exists (select 1 from unnest(v_ids) as x(tag_id)
                 where not exists (select 1 from helpdesk_tags g where g.id = x.tag_id and g.customer_id = v_customer)) then
    raise exception 'invalid_tag' using errcode = '22023';
  end if;
  delete from ticket_tags where ticket_id = v_ticket.id and not (tag_id = any (v_ids));
  insert into ticket_tags (ticket_id, tag_id, created_by)
  select v_ticket.id, x, auth.uid() from (select distinct unnest(v_ids) as x) s
  on conflict (ticket_id, tag_id) do nothing;
end $$;
revoke all on function public.helpdesk_set_tags(uuid, uuid[]) from public, anon;
grant execute on function public.helpdesk_set_tags(uuid, uuid[]) to authenticated, service_role;

create or replace function public.helpdesk_mark_seen(p_ticket_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_ticket tickets := helpdesk_client_ticket(p_ticket_id);
begin
  insert into helpdesk_reads (user_id, ticket_id, seen_at) values (auth.uid(), v_ticket.id, now())
  on conflict (user_id, ticket_id) do update set seen_at = excluded.seen_at;
end $$;
revoke all on function public.helpdesk_mark_seen(uuid) from public, anon;
grant execute on function public.helpdesk_mark_seen(uuid) to authenticated, service_role;

create or replace function public.helpdesk_set_email_updates(p_on boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  if helpdesk_my_customer_id() is null then
    raise exception 'not_a_helpdesk_client' using errcode = '42501';
  end if;
  update helpdesk_users set email_updates = coalesce(p_on, true) where user_id = auth.uid();
end $$;
revoke all on function public.helpdesk_set_email_updates(boolean) from public, anon;
grant execute on function public.helpdesk_set_email_updates(boolean) to authenticated, service_role;

-- D10: the owner of each of the caller's projects as "First L." + work email. No other staff data.
create or replace function public.helpdesk_my_contacts()
returns table (project_id uuid, project_name text, contact_name text, contact_email text)
language sql stable security definer
set search_path = public
as $$
  select pr.id, pr.name,
         nullif(btrim(split_part(btrim(coalesce(p.full_name, '')), ' ', 1) || ' ' ||
           case when split_part(btrim(coalesce(p.full_name, '')), ' ', 2) <> ''
                then upper(left(split_part(btrim(p.full_name), ' ', 2), 1)) || '.' else '' end), ''),
         u.email::text
    from projects pr
    join project_members m on m.project_id = pr.id and m.is_owner
    join profiles p on p.id = m.user_id and p.role <> 'client'
    join auth.users u on u.id = m.user_id
   where pr.id = any (my_helpdesk_project_ids())
   order by pr.name
$$;
revoke all on function public.helpdesk_my_contacts() from public, anon;
grant execute on function public.helpdesk_my_contacts() to authenticated, service_role;

-- ── 7. Triggers ───────────────────────────────────────────────────────────────
-- origin: whoever inserts without one gets 'inbox' (filed from a Desk email) or 'hub'.
create or replace function public.tickets_helpdesk_origin()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.origin is null then
    new.origin := case when new.source_inbox_id is not null then 'inbox' else 'hub' end;
  end if;
  return new;
end $$;
revoke all on function public.tickets_helpdesk_origin() from public, anon;
grant execute on function public.tickets_helpdesk_origin() to authenticated, service_role;

drop trigger if exists tickets_helpdesk_origin on public.tickets;
create trigger tickets_helpdesk_origin before insert on public.tickets
  for each row execute function public.tickets_helpdesk_origin();

-- D8: a client-facing status change (N2 label changes) of a client_visible ticket, made by staff, is "new" for the client.
create or replace function public.tickets_helpdesk_activity()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.client_visible
     and helpdesk_client_label(old.status) <> helpdesk_client_label(new.status)
     and coalesce(get_my_role(), '') <> 'client' then
    new.client_activity_at := now();
  end if;
  return new;
end $$;
revoke all on function public.tickets_helpdesk_activity() from public, anon;
grant execute on function public.tickets_helpdesk_activity() to authenticated, service_role;

drop trigger if exists tickets_z_helpdesk_activity on public.tickets;
create trigger tickets_z_helpdesk_activity before update of status on public.tickets
  for each row when (old.status is distinct from new.status) execute function public.tickets_helpdesk_activity();

-- D8: a staff "Reply to client" comment. SECURITY DEFINER so the stamp isn't judged by tickets_guard_update as the
-- commenter's edit (current_user is then the owner, which the guard lets through).
create or replace function public.ticket_comments_helpdesk_activity()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.visibility = 'client'
     and coalesce((select role from profiles where id = new.author_id), '') <> 'client' then
    update tickets set client_activity_at = now() where id = new.ticket_id and client_visible;
  end if;
  return null;
end $$;
revoke all on function public.ticket_comments_helpdesk_activity() from public, anon;
grant execute on function public.ticket_comments_helpdesk_activity() to authenticated, service_role;

drop trigger if exists ticket_comments_helpdesk_activity on public.ticket_comments;
create trigger ticket_comments_helpdesk_activity after insert on public.ticket_comments
  for each row when (new.visibility = 'client') execute function public.ticket_comments_helpdesk_activity();

-- ── 8. handle_new_hub_user: no hub_users row for Helpdesk clients ─────────────
-- Body verbatim from 045 apart from the early return.
create or replace function public.handle_new_hub_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_full_name  text;
  v_first_name text;
  v_last_name  text;
  v_external_id text;
begin
  -- Task 666: Helpdesk clients (set by the add-user route; app_metadata is not user-editable) are not Hub users.
  if new.raw_app_meta_data->>'account_type' = 'client' then
    return new;
  end if;

  v_full_name := coalesce(
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'name',
    new.raw_user_meta_data->>'display_name',
    split_part(new.email, '@', 1)
  );

  v_first_name := coalesce(
    new.raw_user_meta_data->>'first_name',
    split_part(v_full_name, ' ', 1)
  );

  v_last_name := coalesce(
    new.raw_user_meta_data->>'last_name',
    nullif(trim(substring(v_full_name from position(' ' in v_full_name || ' '))), '')
  );

  -- external_id: Zoho sends the ZUID in the 'sub' claim as "{ZUID}.{identifier}"
  v_external_id := nullif(split_part(new.raw_user_meta_data->>'sub', '.', 1), '');

  insert into public.hub_users (id, email, first_name, last_name, role, external_id)
  values (
    new.id,
    new.email,
    v_first_name,
    v_last_name,
    null,  -- role is always NULL on creation; Super Admin assigns later
    v_external_id
  )
  on conflict (id) do update set
    email       = excluded.email,
    first_name  = coalesce(hub_users.first_name, excluded.first_name),
    last_name   = coalesce(hub_users.last_name,  excluded.last_name),
    external_id = coalesce(hub_users.external_id, excluded.external_id),
    updated_at  = now();

  return new;
end;
$$;
revoke all on function public.handle_new_hub_user() from public, anon;
grant execute on function public.handle_new_hub_user() to authenticated, service_role;

-- ── 9. Backfill (D2) ──────────────────────────────────────────────────────────
-- Runs as the migration owner: tickets_guard_update lets it through; status is untouched, so 217 logs nothing.
update public.tickets set origin = case when source_inbox_id is not null then 'inbox' else 'hub' end where origin is null;

update public.tickets set client_visible = true
 where not client_visible and status <> 'closed'
   and (source_inbox_id is not null
        or created_by in (select id from public.profiles where role in ('pm', 'admin', 'super_admin')));

-- ── 10. Seed helpdesk.manage_client_users (N1) ────────────────────────────────
do $$
begin
  alter table public.role_permissions disable trigger role_permissions_log;
  insert into public.role_permissions (role, action, scope, params) values
    ('pm', 'helpdesk.manage_client_users', 'all', null),
    ('developer', 'helpdesk.manage_client_users', 'none', null),
    ('marketing', 'helpdesk.manage_client_users', 'none', null),
    ('hr', 'helpdesk.manage_client_users', 'none', null),
    ('client', 'helpdesk.manage_client_users', 'none', null)
  on conflict (role, action) do nothing;
  alter table public.role_permissions enable trigger role_permissions_log;
end $$;

commit;
