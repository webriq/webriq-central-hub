-- Migration 196 (renumbered from 195 on 2026-12-04; it shared 195 with 195_translate_llm_layer.sql): configurable role permissions (task 508)
--
-- One row per (role, action) → scope ('all' | 'member' | 'own' | 'none') + optional params
-- (list-type actions, e.g. {"statuses": [...]}). The action catalog lives in code:
-- src/lib/permissions/catalog.ts — the seed below is generated from its defaults (= today's
-- hard-coded behaviour) and _docs/task/508-configurable-role-permissions.check.ts asserts they match.
-- admin / super_admin are never stored: they always have full access (my_permission → 'all').
-- Admins edit the rows in Settings › Role permissions; every change lands in
-- role_permissions_history via trigger.
--
-- APPLIED to production (verified 2026-12-04: tables, functions, 2 triggers, 105 seed rows). Before it was
-- applied the app ran on the catalog defaults (src/lib/permissions/load.ts).
-- Safe to re-run: create … if not exists, seed with on conflict do nothing.
--
-- ─── Rollback (verbatim) ──────────────────────────────────────────────────────
-- drop function if exists public.my_permission(text);
-- drop table if exists public.role_permissions_history;
-- drop table if exists public.role_permissions;
-- drop function if exists public.role_permissions_stamp();
-- drop function if exists public.role_permissions_log();
-- ────────────────────────────────────────────────────────────────────────────

create table if not exists public.role_permissions (
  role       text not null check (role in ('pm', 'developer', 'marketing', 'hr', 'client')),
  action     text not null check (action ~ '^[a-z]+\.[a-z_]+$'),
  scope      text not null check (scope in ('all', 'member', 'own', 'none')),
  params     jsonb,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (role, action)
);

create table if not exists public.role_permissions_history (
  id         uuid primary key default gen_random_uuid(),
  role       text not null,
  action     text not null,
  old_scope  text,
  new_scope  text,
  old_params jsonb,
  new_params jsonb,
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists idx_role_permissions_history_changed_at on public.role_permissions_history (changed_at desc);

alter table public.role_permissions enable row level security;
alter table public.role_permissions_history enable row level security;

-- Every signed-in user reads (the app needs its own role's rows); only admins write.
drop policy if exists "role_permissions_read" on public.role_permissions;
create policy "role_permissions_read" on public.role_permissions
  for select to authenticated using (true);
drop policy if exists "role_permissions_admin_write" on public.role_permissions;
create policy "role_permissions_admin_write" on public.role_permissions
  for all to authenticated
  using (get_my_role() in ('admin', 'super_admin'))
  with check (get_my_role() in ('admin', 'super_admin'));

-- History: admins read; nobody writes directly (the trigger below is security definer).
drop policy if exists "role_permissions_history_admin_read" on public.role_permissions_history;
create policy "role_permissions_history_admin_read" on public.role_permissions_history
  for select to authenticated using (get_my_role() in ('admin', 'super_admin'));

create or replace function public.my_permission(p_action text)
returns text
language sql stable security definer
set search_path = public
as $$
  select case
    when get_my_role() in ('admin', 'super_admin') then 'all'
    else coalesce((select scope from role_permissions where role = get_my_role() and action = p_action), 'none')
  end
$$;

-- Stamp who changed a row, so the app can't forget or spoof it.
create or replace function public.role_permissions_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

create or replace function public.role_permissions_log()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    insert into role_permissions_history (role, action, old_scope, new_scope, old_params, new_params, changed_by)
    values (old.role, old.action, old.scope, null, old.params, null, auth.uid());
    return old;
  end if;
  if tg_op = 'UPDATE' and new.scope is not distinct from old.scope and new.params is not distinct from old.params then
    return new;
  end if;
  insert into role_permissions_history (role, action, old_scope, new_scope, old_params, new_params, changed_by)
  values (new.role, new.action,
          case when tg_op = 'UPDATE' then old.scope end, new.scope,
          case when tg_op = 'UPDATE' then old.params end, new.params,
          auth.uid());
  return new;
end $$;

-- Triggers go on after the seed so the seed doesn't fill the history.
drop trigger if exists role_permissions_stamp on public.role_permissions;
drop trigger if exists role_permissions_log on public.role_permissions;

-- ─── Seed: generated from the catalog defaults (task 508) ────────────────────
insert into public.role_permissions (role, action, scope, params) values
  ('pm', 'tasks.edit', 'all', null),
  ('developer', 'tasks.edit', 'own', null),
  ('marketing', 'tasks.edit', 'none', null),
  ('hr', 'tasks.edit', 'none', null),
  ('client', 'tasks.edit', 'none', null),
  ('pm', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('developer', 'tasks.assignee_status', 'own', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('marketing', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('hr', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('client', 'tasks.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('pm', 'tickets.edit', 'all', null),
  ('developer', 'tickets.edit', 'own', null),
  ('marketing', 'tickets.edit', 'none', null),
  ('hr', 'tickets.edit', 'none', null),
  ('client', 'tickets.edit', 'none', null),
  ('pm', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('developer', 'tickets.assignee_status', 'own', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('marketing', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('hr', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('client', 'tickets.assignee_status', 'none', '{"statuses":["in_progress","ready_for_qa"]}'::jsonb),
  ('pm', 'mcp.projects_read', 'all', null),
  ('developer', 'mcp.projects_read', 'all', null),
  ('marketing', 'mcp.projects_read', 'none', null),
  ('hr', 'mcp.projects_read', 'none', null),
  ('client', 'mcp.projects_read', 'none', null),
  ('pm', 'mcp.tasks_read', 'all', null),
  ('developer', 'mcp.tasks_read', 'all', null),
  ('marketing', 'mcp.tasks_read', 'none', null),
  ('hr', 'mcp.tasks_read', 'none', null),
  ('client', 'mcp.tasks_read', 'none', null),
  ('pm', 'mcp.tasks_manage', 'all', null),
  ('developer', 'mcp.tasks_manage', 'none', null),
  ('marketing', 'mcp.tasks_manage', 'none', null),
  ('hr', 'mcp.tasks_manage', 'none', null),
  ('client', 'mcp.tasks_manage', 'none', null),
  ('pm', 'mcp.tasks_delete', 'all', null),
  ('developer', 'mcp.tasks_delete', 'none', null),
  ('marketing', 'mcp.tasks_delete', 'none', null),
  ('hr', 'mcp.tasks_delete', 'none', null),
  ('client', 'mcp.tasks_delete', 'none', null),
  ('pm', 'mcp.classifications_read', 'all', null),
  ('developer', 'mcp.classifications_read', 'none', null),
  ('marketing', 'mcp.classifications_read', 'none', null),
  ('hr', 'mcp.classifications_read', 'none', null),
  ('client', 'mcp.classifications_read', 'none', null),
  ('pm', 'mcp.classifications_write', 'all', null),
  ('developer', 'mcp.classifications_write', 'none', null),
  ('marketing', 'mcp.classifications_write', 'none', null),
  ('hr', 'mcp.classifications_write', 'none', null),
  ('client', 'mcp.classifications_write', 'none', null),
  ('pm', 'mcp.tickets_read', 'all', null),
  ('developer', 'mcp.tickets_read', 'none', null),
  ('marketing', 'mcp.tickets_read', 'none', null),
  ('hr', 'mcp.tickets_read', 'none', null),
  ('client', 'mcp.tickets_read', 'none', null),
  ('pm', 'mcp.filed_tickets_read', 'all', null),
  ('developer', 'mcp.filed_tickets_read', 'none', null),
  ('marketing', 'mcp.filed_tickets_read', 'none', null),
  ('hr', 'mcp.filed_tickets_read', 'none', null),
  ('client', 'mcp.filed_tickets_read', 'none', null),
  ('pm', 'mcp.orchestration_run', 'all', null),
  ('developer', 'mcp.orchestration_run', 'none', null),
  ('marketing', 'mcp.orchestration_run', 'none', null),
  ('hr', 'mcp.orchestration_run', 'none', null),
  ('client', 'mcp.orchestration_run', 'none', null),
  ('pm', 'nav.customers', 'all', null),
  ('developer', 'nav.customers', 'none', null),
  ('marketing', 'nav.customers', 'all', null),
  ('hr', 'nav.customers', 'all', null),
  ('client', 'nav.customers', 'all', null),
  ('pm', 'nav.desk', 'all', null),
  ('developer', 'nav.desk', 'none', null),
  ('marketing', 'nav.desk', 'all', null),
  ('hr', 'nav.desk', 'all', null),
  ('client', 'nav.desk', 'all', null),
  ('pm', 'nav.orders', 'all', null),
  ('developer', 'nav.orders', 'none', null),
  ('marketing', 'nav.orders', 'none', null),
  ('hr', 'nav.orders', 'none', null),
  ('client', 'nav.orders', 'none', null),
  ('pm', 'nav.orchestration', 'all', null),
  ('developer', 'nav.orchestration', 'none', null),
  ('marketing', 'nav.orchestration', 'none', null),
  ('hr', 'nav.orchestration', 'none', null),
  ('client', 'nav.orchestration', 'none', null),
  ('pm', 'nav.quick_links', 'all', null),
  ('developer', 'nav.quick_links', 'none', null),
  ('marketing', 'nav.quick_links', 'none', null),
  ('hr', 'nav.quick_links', 'none', null),
  ('client', 'nav.quick_links', 'none', null),
  ('pm', 'nav.time_logs', 'all', null),
  ('developer', 'nav.time_logs', 'all', null),
  ('marketing', 'nav.time_logs', 'none', null),
  ('hr', 'nav.time_logs', 'all', null),
  ('client', 'nav.time_logs', 'none', null),
  ('pm', 'nav.hr', 'all', null),
  ('developer', 'nav.hr', 'all', null),
  ('marketing', 'nav.hr', 'all', null),
  ('hr', 'nav.hr', 'all', null),
  ('client', 'nav.hr', 'none', null),
  ('pm', 'nav.drive', 'all', null),
  ('developer', 'nav.drive', 'all', null),
  ('marketing', 'nav.drive', 'all', null),
  ('hr', 'nav.drive', 'all', null),
  ('client', 'nav.drive', 'none', null)
on conflict (role, action) do nothing;
-- ─── End seed ────────────────────────────────────────────────────────────────

create trigger role_permissions_stamp
  before insert or update on public.role_permissions
  for each row execute function public.role_permissions_stamp();
create trigger role_permissions_log
  after insert or update or delete on public.role_permissions
  for each row execute function public.role_permissions_log();
