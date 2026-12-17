-- Task 666 — runs migration 259 on a throwaway Postgres (15+) against a minimal copy of the schema and staff policies, then
-- asserts the Helpdesk access matrix and the client RPC rules. Any failed assertion stops the script (ON_ERROR_STOP).
--   createdb h666 && psql -d h666 -v ON_ERROR_STOP=1 -v mig=<repo>/supabase/migrations/259_helpdesk_client_gateway.sql \
--     -f _docs/task/666-helpdesk-rls.sql-check.sql
-- Never point it at a real database: it creates roles, an `auth` schema and tables.
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- ── Minimal Supabase shape ────────────────────────────────────────────────────
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to authenticated;
grant select on auth.users to service_role;

create table customers (customer_id text primary key, name text, is_test boolean not null default false);
create table customer_products (id uuid primary key default gen_random_uuid(), customer_id text);
create table profiles (id uuid primary key, role text not null, full_name text, customer_id text, is_test_user boolean not null default false);
create table projects (id uuid primary key, customer_id text not null, name text not null, status text not null default 'active', is_test boolean not null default false);
create table project_members (id uuid primary key default gen_random_uuid(), project_id uuid, user_id uuid, is_owner boolean not null default false);
create table tickets (id uuid primary key default gen_random_uuid(), project_id uuid not null, title text not null, description text,
  status text not null default 'open', severity text, created_by uuid, source_inbox_id uuid, assignees uuid[],
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table ticket_comments (id uuid primary key default gen_random_uuid(), ticket_id uuid not null references tickets(id) on delete cascade,
  author_id uuid, author_name text, author_email text, body text not null, created_at timestamptz not null default now());
create table attachments (id uuid primary key default gen_random_uuid(), entity_type text not null, entity_id uuid not null, filename text);
create table tasks (id uuid primary key default gen_random_uuid(), project_id uuid, title text);
create table task_comments (id uuid primary key default gen_random_uuid(), task_id uuid, body text);
create table hub_users (id uuid primary key, email text, first_name text, last_name text, role text, external_id text, updated_at timestamptz);
create table role_permissions (role text, action text, scope text, params jsonb, primary key (role, action));
create function role_permissions_log() returns trigger language plpgsql as $$ begin return new; end $$;
create trigger role_permissions_log after insert on role_permissions for each row execute function role_permissions_log();

create function get_my_role() returns text language sql stable security definer set search_path = public as $$ select role from profiles where id = auth.uid() $$;
-- 196's my_permission(), verbatim.
create function my_permission(p_action text) returns text language sql stable security definer set search_path = public as $$
  select case when get_my_role() in ('admin', 'super_admin') then 'all'
    else coalesce((select scope from role_permissions where role = get_my_role() and action = p_action), 'none') end $$;
create function get_my_customer_id() returns text language sql stable security definer set search_path = public as $$ select customer_id from profiles where id = auth.uid() $$;
create function get_my_is_test_user() returns boolean language sql stable security definer set search_path = public as $$ select coalesce((select is_test_user from profiles where id = auth.uid()), false) $$;
create function is_test_project(p uuid) returns boolean language sql stable security definer set search_path = public as $$ select coalesce((select is_test from projects where id = p), false) $$;

-- handle_new_hub_user as 045 left it (259 replaces it) + the auth trigger (008)
create function handle_new_hub_user() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into hub_users (id, email) values (new.id, new.email) on conflict (id) do nothing; return new; end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_hub_user();

-- Staff policies as they stand (048 / 181 / 187 / 216, simplified to what matters here)
alter table customers enable row level security; alter table customer_products enable row level security;
alter table profiles enable row level security; alter table projects enable row level security;
alter table project_members enable row level security; alter table tickets enable row level security;
alter table ticket_comments enable row level security; alter table attachments enable row level security;
alter table tasks enable row level security; alter table task_comments enable row level security;
create policy customers_staff_read on customers for select to authenticated using (get_my_role() in ('admin','super_admin','pm','developer','hr','marketing'));
create policy customers_client_read on customers for select to authenticated using (get_my_role() = 'client' and customer_id = get_my_customer_id());
create policy customers_test_hidden on customers as restrictive for select to authenticated using (not is_test or get_my_is_test_user());
create policy customers_test_user_all on customers for all to authenticated using (is_test and get_my_is_test_user()) with check (is_test and get_my_is_test_user());
create policy profiles_read_own on profiles for select to authenticated using (auth.uid() = id or get_my_role() in ('admin','super_admin','pm','developer'));
create policy projects_staff_read on projects for select to authenticated using (get_my_role() in ('admin','super_admin','pm','developer'));
create policy projects_test_hidden on projects as restrictive for select to authenticated using (not is_test or get_my_is_test_user());
create policy projects_test_user_all on projects for all to authenticated using (is_test and get_my_is_test_user()) with check (is_test and get_my_is_test_user());
create policy project_members_staff on project_members for select to authenticated using (get_my_role() in ('admin','super_admin','pm','developer'));
create policy tickets_staff_read on tickets for select to authenticated using (get_my_role() in ('admin','super_admin','pm','developer'));
create policy tickets_pm_insert on tickets for insert to authenticated with check (get_my_role() in ('admin','super_admin','pm'));
create policy tickets_update on tickets for update to authenticated using (get_my_role() in ('admin','super_admin','pm') or auth.uid() = any (assignees)) with check (true);
create policy tickets_test_hidden on tickets as restrictive for select to authenticated using (get_my_is_test_user() or not is_test_project(project_id));
create policy tickets_test_user_all on tickets for all to authenticated using (get_my_is_test_user() and is_test_project(project_id)) with check (get_my_is_test_user() and is_test_project(project_id));
create policy ticket_comments_staff on ticket_comments for all to authenticated using (get_my_role() in ('admin','super_admin','pm','developer')) with check (get_my_role() in ('admin','super_admin','pm','developer'));
create policy ticket_comments_test_user_all on ticket_comments for all to authenticated
  using (get_my_is_test_user() and exists (select 1 from tickets t where t.id = ticket_id and is_test_project(t.project_id)))
  with check (get_my_is_test_user() and exists (select 1 from tickets t where t.id = ticket_id and is_test_project(t.project_id)));
create policy attachments_staff_read on attachments for select to authenticated using (get_my_role() in ('admin','super_admin','pm','developer'));
create policy tasks_staff_read on tasks for select to authenticated using (get_my_role() in ('admin','super_admin','pm','developer'));
create policy tasks_test_user_all on tasks for all to authenticated using (get_my_is_test_user() and is_test_project(project_id)) with check (get_my_is_test_user() and is_test_project(project_id));

-- tickets_guard_update (216), reduced to "an assignee-only developer may change status and nothing else"
create function tickets_guard_update() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if get_my_role() = 'developer' and (to_jsonb(new) - 'status' - 'updated_at') is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'Your role is not permitted to edit tickets' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tickets_guard_update before update on tickets for each row execute function tickets_guard_update();

-- ── Data before 259 (backfill inputs) ─────────────────────────────────────────
insert into customers values ('WRQ-CLIENT-000A', 'UFP', false), ('WRQ-CLIENT-000B', 'Other', false),
  ('WRQ-CLIENT-00T1', 'Test One', true), ('WRQ-CLIENT-00T2', 'Test Two', true);
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'pm@webriq.test'), ('00000000-0000-0000-0000-0000000000a2', 'dev@webriq.test');
insert into profiles values
  ('00000000-0000-0000-0000-0000000000a1', 'pm', 'Sam Taylor', null, false),
  ('00000000-0000-0000-0000-0000000000a2', 'developer', 'Dee Veloper', null, false);
insert into projects values
  ('00000000-0000-0000-0000-00000000d00a', 'WRQ-CLIENT-000A', 'UFP website', 'active', false),
  ('00000000-0000-0000-0000-00000000d0ad', 'WRQ-CLIENT-000A', 'UFP old site', 'deleted', false),
  ('00000000-0000-0000-0000-00000000d00b', 'WRQ-CLIENT-000B', 'Other site', 'active', false),
  ('00000000-0000-0000-0000-00000000d0e1', 'WRQ-CLIENT-00T1', 'Test one site', 'active', true),
  ('00000000-0000-0000-0000-00000000d0e2', 'WRQ-CLIENT-00T2', 'Test two site', 'active', true);
insert into project_members (project_id, user_id, is_owner) values ('00000000-0000-0000-0000-00000000d00a', '00000000-0000-0000-0000-0000000000a1', true);
insert into tickets (id, project_id, title, status, created_by, source_inbox_id) values
  ('00000000-0000-0000-0000-0000000b0001', '00000000-0000-0000-0000-00000000d00a', 'pm open', 'open', '00000000-0000-0000-0000-0000000000a1', null),
  ('00000000-0000-0000-0000-0000000b0002', '00000000-0000-0000-0000-00000000d00a', 'pm closed', 'closed', '00000000-0000-0000-0000-0000000000a1', null),
  ('00000000-0000-0000-0000-0000000b0003', '00000000-0000-0000-0000-00000000d00a', 'dev open', 'open', '00000000-0000-0000-0000-0000000000a2', null),
  ('00000000-0000-0000-0000-0000000b0004', '00000000-0000-0000-0000-00000000d00a', 'email open', 'in_progress', null, '00000000-0000-0000-0000-00000000e001');
insert into tasks (project_id, title) values ('00000000-0000-0000-0000-00000000d00a', 'build task'), ('00000000-0000-0000-0000-00000000d0e2', 'test two task');

-- ── Migration 259 ─────────────────────────────────────────────────────────────
\i :mig

grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;

-- ── Backfill (D2) ─────────────────────────────────────────────────────────────
do $$ begin
  assert (select client_visible from tickets where title = 'pm open'), 'pm-created open ticket should be visible';
  assert not (select client_visible from tickets where title = 'pm closed'), 'closed ticket stays hidden';
  assert not (select client_visible from tickets where title = 'dev open'), 'developer ticket stays hidden';
  assert (select client_visible and origin = 'inbox' from tickets where title = 'email open'), 'email-filed open ticket visible, origin inbox';
  assert (select origin from tickets where title = 'pm open') = 'hub', 'staff ticket origin hub';
  assert (select count(*) from role_permissions where action = 'helpdesk.manage_client_users') = 5, 'seed rows';
end $$;

-- ── Client users (what the add-user route does with the service role) ─────────
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'chris@ufp.test', '{"account_type":"client"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'mike@ufp.test', '{"account_type":"client"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'tess@t1.test', '{"account_type":"client"}'),
  ('00000000-0000-0000-0000-0000000000c4', 'gone@ufp.test', '{"account_type":"client"}'),
  ('00000000-0000-0000-0000-0000000000c5', 'pending.staff@webriq.test', '{}');
do $$ begin
  assert not exists (select 1 from hub_users where id in ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2',
    '00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c4')), 'clients get no hub_users row';
  assert exists (select 1 from hub_users where email = 'pending.staff@webriq.test'), 'staff still get a hub_users row';
end $$;
insert into profiles values
  ('00000000-0000-0000-0000-0000000000c1', 'client', 'Chris Underwood', 'WRQ-CLIENT-000A', false),
  ('00000000-0000-0000-0000-0000000000c2', 'client', 'Mike Owens', 'WRQ-CLIENT-000A', false),
  ('00000000-0000-0000-0000-0000000000c3', 'client', 'Tess Ter', 'WRQ-CLIENT-00T1', true),
  ('00000000-0000-0000-0000-0000000000c4', 'client', 'Gone User', 'WRQ-CLIENT-000A', false),
  -- a staff member who signed in before an admin set their role: profile role is 'client' (handle_new_user default)
  ('00000000-0000-0000-0000-0000000000c5', 'client', 'Pending Staff', 'WRQ-CLIENT-000A', false);
insert into helpdesk_users (user_id, customer_id, email, removed_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'WRQ-CLIENT-000A', 'chris@ufp.test', null),
  ('00000000-0000-0000-0000-0000000000c2', 'WRQ-CLIENT-000A', 'mike@ufp.test', null),
  ('00000000-0000-0000-0000-0000000000c3', 'WRQ-CLIENT-00T1', 'tess@t1.test', null),
  ('00000000-0000-0000-0000-0000000000c4', 'WRQ-CLIENT-000A', 'gone@ufp.test', now());

-- Tickets after 259
insert into tickets (id, project_id, title, status, client_visible) values
  ('00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-00000000d00a', 'A visible', 'open', true),
  ('00000000-0000-0000-0000-0000000a0002', '00000000-0000-0000-0000-00000000d00a', 'A hidden', 'open', false),
  ('00000000-0000-0000-0000-0000000a0003', '00000000-0000-0000-0000-00000000d0ad', 'A deleted project', 'open', true),
  ('00000000-0000-0000-0000-0000000a0004', '00000000-0000-0000-0000-00000000d00a', 'A closed', 'closed', true),
  ('00000000-0000-0000-0000-0000000a0005', '00000000-0000-0000-0000-00000000d00a', 'A review', 'for_client_approval', true),
  ('00000000-0000-0000-0000-0000000b0101', '00000000-0000-0000-0000-00000000d00b', 'B visible', 'open', true),
  ('00000000-0000-0000-0000-0000000f0001', '00000000-0000-0000-0000-00000000d0e1', 'T1 visible', 'open', true),
  ('00000000-0000-0000-0000-0000000f0002', '00000000-0000-0000-0000-00000000d0e1', 'T1 hidden', 'open', false),
  ('00000000-0000-0000-0000-0000000f0003', '00000000-0000-0000-0000-00000000d0e2', 'T2 visible', 'open', true);
insert into ticket_comments (id, ticket_id, author_id, body, visibility) values
  ('00000000-0000-0000-0000-00000000cc01', '00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000000a1', 'internal note', 'internal'),
  ('00000000-0000-0000-0000-00000000cc02', '00000000-0000-0000-0000-0000000a0001', '00000000-0000-0000-0000-0000000000a1', 'reply to client', 'client');
insert into attachments (entity_type, entity_id, filename) values
  ('issue', '00000000-0000-0000-0000-0000000a0001', 'visible-ticket.pdf'), ('issue', '00000000-0000-0000-0000-0000000a0002', 'hidden-ticket.pdf'),
  ('comment', '00000000-0000-0000-0000-00000000cc01', 'internal-comment.pdf'), ('comment', '00000000-0000-0000-0000-00000000cc02', 'client-comment.pdf');
do $$ begin
  assert (select client_activity_at is not null from tickets where title = 'A visible'), 'staff reply to client stamps client_activity_at';
end $$;

-- ── As Chris (client, customer A) ─────────────────────────────────────────────
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false);
do $$ begin
  assert (select array_agg(title order by title) from tickets) = array['A closed', 'A review', 'A visible', 'email open', 'pm open'],
    format('Chris sees only A''s visible tickets on live projects, got %s', (select array_agg(title order by title) from tickets));
  assert (select array_agg(body) from ticket_comments) = array['reply to client'], 'Chris sees only client comments';
  assert (select array_agg(filename order by filename) from attachments) = array['client-comment.pdf', 'visible-ticket.pdf'], 'Chris sees only visible attachments';
  assert (select count(*) from projects) = 0, 'no direct project reads';
  assert (select count(*) from tasks) = 0, 'never tasks';
  assert (select array_agg(customer_id) from customers) = array['WRQ-CLIENT-000A'], 'own customer only';
  assert (select array_agg(name order by name) from helpdesk_my_projects()) = array['UFP website'], 'project picker: own live projects';
  assert (select count(*) from helpdesk_users) = 1, 'own helpdesk_users row only';
  assert (select contact_name from helpdesk_my_contacts()) = 'Sam T.', 'contact is the owner as First L.';
end $$;
-- direct writes are refused
do $$ begin
  insert into tickets (project_id, title) values ('00000000-0000-0000-0000-00000000d00a', 'sneaky');
  raise exception 'client direct insert should fail';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update tickets set title = 'x' where title = 'A visible';
  assert not found, 'client direct update changes nothing';
exception when insufficient_privilege then null; end $$;
-- RPCs
do $$
declare v uuid; v_tag uuid; v_tag2 uuid;
begin
  v_tag := helpdesk_create_tag('  External  ');
  v_tag2 := helpdesk_create_tag('external');
  assert v_tag = v_tag2, 'same tag name (any case) returns the existing tag';
  v := helpdesk_create_request('00000000-0000-0000-0000-00000000d00a', 'New page', E'Line 1\n<b>2</b>', 'development', true, array[v_tag],
    '[{"url":"https://example.com/a","label":"Spec"}]'::jsonb);
  assert (select client_visible and origin = 'helpdesk' and severity = 'Major' and request_type = 'development' and status = 'open'
            and description = '<p>Line 1<br>&lt;b&gt;2&lt;/b&gt;</p>' from tickets where id = v), 'created request shape';
  assert (select count(*) from ticket_tags where ticket_id = v) = 1 and (select count(*) from ticket_links where ticket_id = v) = 1, 'tags and links saved';
  perform helpdesk_add_comment(v, 'More info', '[]'::jsonb);
  assert (select count(*) from ticket_comments where ticket_id = v and visibility = 'client') = 1, 'client comment saved';
  perform helpdesk_mark_seen('00000000-0000-0000-0000-0000000a0001');
  perform helpdesk_set_tags(v, '{}');
  assert (select count(*) from ticket_tags where ticket_id = v) = 0, 'tags cleared';
  perform helpdesk_set_email_updates(false);
  assert not (select email_updates from helpdesk_users), 'email updates off';
end $$;
do $$ begin perform helpdesk_create_request('00000000-0000-0000-0000-00000000d00b', 't', 'd', 'support', false, null, null); raise exception 'x';
exception when others then assert sqlerrm = 'not_found', 'other customer project → not_found, got ' || sqlerrm; end $$;
do $$ begin perform helpdesk_add_comment('00000000-0000-0000-0000-0000000a0002', 'hi', null); raise exception 'x';
exception when others then assert sqlerrm = 'not_found', 'hidden ticket → not_found, got ' || sqlerrm; end $$;
do $$ begin perform helpdesk_add_comment('00000000-0000-0000-0000-0000000b0101', 'hi', null); raise exception 'x';
exception when others then assert sqlerrm = 'not_found', 'other customer ticket → not_found, got ' || sqlerrm; end $$;
do $$ begin perform helpdesk_reopen('00000000-0000-0000-0000-0000000a0001', 'why'); raise exception 'x';
exception when others then assert sqlerrm = 'invalid_state', 'reopen a non-closed request → invalid_state, got ' || sqlerrm; end $$;
do $$ begin perform helpdesk_reopen('00000000-0000-0000-0000-0000000a0004', '  '); raise exception 'x';
exception when others then assert sqlerrm = 'reason_required', 'reopen needs a reason, got ' || sqlerrm; end $$;
do $$ begin perform helpdesk_review('00000000-0000-0000-0000-0000000a0005', 'changes', ''); raise exception 'x';
exception when others then assert sqlerrm = 'note_required', 'request changes needs a note, got ' || sqlerrm; end $$;
do $$ begin perform helpdesk_add_comment('00000000-0000-0000-0000-0000000a0001', 'x', '[{"url":"javascript:alert(1)"}]'::jsonb); raise exception 'x';
exception when others then assert sqlerrm = 'invalid_link', 'non-http link refused, got ' || sqlerrm; end $$;
do $$ begin
  perform helpdesk_reopen('00000000-0000-0000-0000-0000000a0004', 'Still broken');
  perform helpdesk_review('00000000-0000-0000-0000-0000000a0005', 'approved', null);
end $$;
reset role;
do $$ begin
  assert (select status from tickets where title = 'A closed') = 'open', 'reopened';
  assert (select status = 'ready_to_merge' and client_review = 'approved' and client_review_at is not null from tickets where title = 'A review'), 'approved';
  assert (select client_activity_at from tickets where title = 'A review') is null, 'a client''s own action is not "new" for clients';
  assert (select count(*) from helpdesk_reads where user_id = '00000000-0000-0000-0000-0000000000c1') >= 2, 'reads recorded';
end $$;

-- ── Tess: client of TEST customer T1, flagged Test User (N7) ──────────────────
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c3', false);
do $$ begin
  assert (select array_agg(title) from tickets) = array['T1 visible'],
    format('test client sees only their own customer''s visible requests, got %s', (select array_agg(title) from tickets));
  assert (select count(*) from tasks) = 0, 'test client sees no tasks (181 test_user_all closed for clients)';
  assert (select count(*) from projects) = 0, 'test client sees no projects';
  assert (select array_agg(customer_id) from customers) = array['WRQ-CLIENT-00T1'], 'test client sees only own customer';
end $$;
do $$ begin
  insert into tickets (project_id, title) values ('00000000-0000-0000-0000-00000000d0e2', 'x');
  raise exception 'test client direct insert should fail';
exception when insufficient_privilege then null; end $$;

-- ── Removed client and pending staff (role client, no active helpdesk_users row) see nothing ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c4', false);
do $$ begin
  assert (select count(*) from tickets) = 0, 'removed client sees nothing';
  assert (select count(*) from helpdesk_my_projects()) = 0, 'removed client: no projects';
end $$;
do $$ begin perform helpdesk_create_tag('x'); raise exception 'x';
exception when others then assert sqlerrm = 'not_a_helpdesk_client', 'removed client refused, got ' || sqlerrm; end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c5', false);
do $$ begin assert (select count(*) from tickets) = 0, 'pending staff with role client sees nothing'; end $$;

-- ── Staff unchanged; a developer's status change stamps activity after the guard ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
do $$ begin
  assert (select count(*) from tickets) = (select count(*) from tickets where not is_test_project(project_id)), 'pm sees every non-test ticket';
  assert (select count(*) from ticket_comments where ticket_id = '00000000-0000-0000-0000-0000000a0001') = 2, 'pm sees internal + client comments';
  assert (select count(*) from helpdesk_users) = 3, 'pm reads Helpdesk users of visible customers (test customer hidden)';
  update tickets set assignees = array['00000000-0000-0000-0000-0000000000a2'::uuid] where title = 'A visible';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', false);
do $$ begin
  update tickets set status = 'in_progress' where title = 'A visible';
  assert found, 'assignee developer may change status';
end $$;
do $$ begin
  update tickets set status = 'ready_for_qa' where title = 'A visible';
end $$;
reset role;
do $$ begin
  assert (select status from tickets where title = 'A visible') = 'ready_for_qa', 'status moved';
end $$;

-- A developer who is a Test User acts as pm on test data: manages the test customer's Helpdesk users, nobody else's.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a3', 'tester@webriq.test');
insert into profiles values ('00000000-0000-0000-0000-0000000000a3', 'developer', 'Test Dev', null, true);
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', false);
do $$ begin
  assert (select array_agg(email) from helpdesk_users) = array['tess@t1.test'], 'test developer sees only the test customer''s Helpdesk users';
end $$;
reset role;

-- The staff policies follow the configurable permission (task 508): a plain developer sees no Helpdesk users until an
-- admin grants helpdesk.manage_client_users, then sees the (non-test) customers' users; a pm loses them when revoked.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a4', 'dev2@webriq.test');
insert into profiles values ('00000000-0000-0000-0000-0000000000a4', 'developer', 'Plain Dev', null, false);
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a4', false);
do $$ begin assert (select count(*) from helpdesk_users) = 0, 'developer without the permission sees no Helpdesk users'; end $$;
reset role;
update role_permissions set scope = 'all' where role = 'developer' and action = 'helpdesk.manage_client_users';
update role_permissions set scope = 'none' where role = 'pm' and action = 'helpdesk.manage_client_users';
set role authenticated;
do $$ begin assert (select count(*) from helpdesk_users) = 3, 'granted developer sees the 3 non-test Helpdesk users'; end $$;
select set_config('request.jwt.claim.sub', (select id::text from profiles where role = 'pm' limit 1), false);
do $$ begin assert (select count(*) from helpdesk_users) = 0, 'pm with the permission revoked sees none'; end $$;
reset role;

\echo '666 RLS check: all assertions passed'
