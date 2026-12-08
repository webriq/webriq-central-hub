-- Task 581 — migration 230 (own_ticket) on a throwaway loopback Postgres. Run by 581-spot-check-own-ticket.sql-check.sh.
-- Part 1 (stubs) runs first, then migrations 229 and 230 from the repo, then part 2 (the assertions, in this file after the marker).
-- Stubs: Supabase roles, auth.uid() and get_my_role() / my_permission() read session settings, minimal profiles / project_members /
-- inbox_messages. The caller is switched with set_config('t.uid' / 't.role') and `set role authenticated`.

-- ===== STUBS =====
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant usage on schema auth to authenticated, anon, service_role;
grant execute on function auth.uid() to authenticated, anon, service_role;
create function public.get_my_role() returns text language sql stable as $$ select nullif(current_setting('t.role', true), '') $$;
create function public.my_permission(p_key text) returns text language sql stable as $$ select 'all'::text $$;
grant execute on function public.get_my_role(), public.my_permission(text) to authenticated;
create table public.profiles (id uuid primary key);
create table public.project_members (project_id uuid not null, user_id uuid not null);
create table public.inbox_messages (
  id bigserial primary key, inbox_id uuid not null, author_type text not null, author_id uuid, visibility text not null default 'public', deleted_at timestamptz
);
grant usage on schema public to authenticated;
insert into public.profiles values
  ('00000000-0000-0000-0000-0000000000a1'), -- pm who replied on the ticket
  ('00000000-0000-0000-0000-0000000000a2'), -- pm with only a deleted internal note
  ('00000000-0000-0000-0000-0000000000a3'), -- pm who never touched it
  ('00000000-0000-0000-0000-0000000000a4'); -- pm on the project
-- ===== END STUBS =====

-- ===== TESTS =====
insert into public.spot_checks (month, due_on, population, sample_size) values ('2026-12-01', '2099-12-31', 2, 2);
insert into public.spot_check_items (id, month, entity_type, entity_id, project_id, work_type, lines) values
  ('00000000-0000-0000-0000-00000000000b', '2026-12-01', 'inbox', '00000000-0000-0000-0000-0000000000c1', null, 'support_fix',
   '[{"key":"reply_complete","label":"x","required":true}]'),
  ('00000000-0000-0000-0000-00000000000d', '2026-12-01', 'task', '00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000e1', 'general_task',
   '[{"key":"documented","label":"x","required":true}]');
insert into public.inbox_messages (inbox_id, author_type, author_id, visibility, deleted_at) values
  ('00000000-0000-0000-0000-0000000000c1', 'staff',  '00000000-0000-0000-0000-0000000000a1', 'public',   null),
  ('00000000-0000-0000-0000-0000000000c1', 'staff',  '00000000-0000-0000-0000-0000000000a2', 'internal', now()),
  ('00000000-0000-0000-0000-0000000000c1', 'client', '00000000-0000-0000-0000-0000000000a3', 'public',   null); -- a client row with a3's id must not count
insert into public.project_members values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a4');

create function pg_temp.mark_as(p_uid text, p_item uuid) returns text language plpgsql as $$
begin
  perform set_config('t.uid', p_uid, false);
  perform set_config('t.role', 'pm', false);
  set role authenticated;
  begin
    perform public.spot_check_mark_line(p_item, case when p_item = '00000000-0000-0000-0000-00000000000b'::uuid then 'reply_complete' else 'documented' end, 'pass', null);
    reset role;
    return 'ok';
  exception when others then
    reset role;
    return sqlerrm;
  end;
end $$;

do $$
declare r text;
begin
  r := pg_temp.mark_as('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000b');
  if r <> 'own_ticket' then raise exception 'FAIL pm who replied: got %', r; end if;
  raise notice 'PASS pm who replied on the ticket -> own_ticket';

  r := pg_temp.mark_as('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000b');
  if r <> 'own_ticket' then raise exception 'FAIL pm with a deleted internal note: got %', r; end if;
  raise notice 'PASS pm with only a deleted internal note -> own_ticket';

  r := pg_temp.mark_as('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-00000000000b');
  if r <> 'ok' then raise exception 'FAIL other pm on the ticket: got %', r; end if;
  raise notice 'PASS another pm (a client row with the same id does not count) -> ok';

  r := pg_temp.mark_as('00000000-0000-0000-0000-0000000000a4', '00000000-0000-0000-0000-00000000000d');
  if r <> 'own_project' then raise exception 'FAIL project member: got %', r; end if;
  raise notice 'PASS project item unchanged: member -> own_project';

  r := pg_temp.mark_as('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000d');
  if r <> 'ok' then raise exception 'FAIL non-member on a project item: got %', r; end if;
  raise notice 'PASS project item unchanged: a ticket replier is not blocked on a task -> ok';
end $$;

do $$
declare v_src text; v_def boolean; v_cfg text[];
begin
  select prosrc, prosecdef, proconfig into v_src, v_def, v_cfg from pg_proc where oid = 'public.spot_check_mark_line(uuid, text, text, text)'::regprocedure;
  if position('own_ticket' in v_src) = 0 or not v_def or v_cfg <> array['search_path=public'] then raise exception 'FAIL post-apply check: %, %, %', position('own_ticket' in v_src), v_def, v_cfg; end if;
  if has_function_privilege('anon', 'public.spot_check_mark_line(uuid, text, text, text)', 'execute') then raise exception 'FAIL anon can execute'; end if;
  if not has_function_privilege('authenticated', 'public.spot_check_mark_line(uuid, text, text, text)', 'execute') then raise exception 'FAIL authenticated cannot execute'; end if;
  raise notice 'PASS post-apply check: own_ticket present, SECURITY DEFINER, search_path=public, authenticated yes, anon no';
end $$;
-- ===== END TESTS =====
