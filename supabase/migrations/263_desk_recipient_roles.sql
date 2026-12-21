-- Migration 263: the same recipient roles in every Desk settings section (task 649)
--
-- What it does
--  Escalation offers Assignees, Assigned PMs, Project owner PM, All PMs and All developers. Ticket check, Desk reminder, Desk triage digest and the mood alerts get those
--  plus All admins. This widens the recipient CHECKs to the six roles and adds the alert audience columns:
--    ticket_check_settings.recipient_roles        (245)  also 'assigned_pm', 'project_owner_pm', 'all_developers'; 'project_pm' stays allowed (a saved value from before 649,
--                                                        read as assigned_pm by the code; no row is rewritten)
--    desk_due_today_settings.recipient_roles      (260)  the six roles (was admins, all_pm)
--    desk_triage_settings.digest_recipient_roles  (262)  the six roles (was admins, all_pm); NULL still means "never chosen"
--    desk_triage_settings.alert_recipient_roles   NEW text[] NULL   the mood alert audience. NULL = never chosen = today's audience (the customer's PMs, else the
--                                                        Escalation "no PM" fallback). An empty array with no people = an admin chose nobody: no alert.
--    desk_triage_settings.alert_recipient_profile_ids NEW uuid[] NOT NULL default '{}'   named people (at most 50), written together with the roles.
--  Nothing changes at release: every existing row already satisfies the wider CHECKs and keeps its value, so each section keeps its audience until an admin edits it.
--
-- The CHECKs were written inline, so their names are not fixed: the DO block finds each one in pg_constraint (the single-column CHECK on that column) and FAILS LOUDLY
-- when it finds none or more than one, so it can never drop the wrong constraint. The new constraints are named <table>_<column>_check.
-- No new policies or grants: the existing admin / super_admin update and staff read policies cover the columns. No SECURITY DEFINER function, so no revoke / grant pair.
-- The code works before this is applied: the runs read only values that already exist, a missing alert column (42703 / PGRST204) means the default audience, and a
-- Settings save that holds a new role is refused with "Needs migration 263" (CHECK violation 23514 → 409) and reverts. Needs migrations 245, 260, 262.
-- WRITTEN, NOT APPLIED.
--
-- ─── Rollback: supabase/rollbacks/263_down.sql (it first rewrites rows that hold the new roles, which loses those choices) ───

begin;

do $$
declare
  roles6 text := $r$array['assignees', 'project_owner_pm', 'assigned_pm', 'all_pm', 'all_developers', 'admins']$r$;
  spec   record;
  attno  smallint;
  names  text[];
begin
  if to_regclass('public.ticket_check_settings') is null then raise exception 'Migration 263 needs ticket_check_settings (migration 245)'; end if;
  if to_regclass('public.desk_due_today_settings') is null then raise exception 'Migration 263 needs desk_due_today_settings (migration 260)'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'desk_triage_settings' and column_name = 'digest_recipient_roles') then
    raise exception 'Migration 263 needs desk_triage_settings.digest_recipient_roles (migration 262)';
  end if;

  for spec in
    select * from (values
      ('ticket_check_settings',   'recipient_roles',       $r$array['assignees', 'project_owner_pm', 'assigned_pm', 'project_pm', 'all_pm', 'all_developers', 'admins']$r$),
      ('desk_due_today_settings', 'recipient_roles',       roles6),
      ('desk_triage_settings',    'digest_recipient_roles', roles6)
    ) as t(tbl, col, allowed)
  loop
    select attnum into attno from pg_attribute where attrelid = format('public.%I', spec.tbl)::regclass and attname = spec.col and not attisdropped;
    if attno is null then raise exception 'Migration 263: column %.% not found', spec.tbl, spec.col; end if;
    select array_agg(conname::text) into names from pg_constraint
      where conrelid = format('public.%I', spec.tbl)::regclass and contype = 'c' and conkey = array[attno];
    if names is null or cardinality(names) <> 1 then
      raise exception 'Migration 263: expected exactly one single-column CHECK on %.%, found %', spec.tbl, spec.col, coalesce(cardinality(names), 0);
    end if;
    execute format('alter table public.%I drop constraint %I', spec.tbl, names[1]);
    execute format('alter table public.%I add constraint %I check (%I <@ %s::text[])', spec.tbl, spec.tbl || '_' || spec.col || '_check', spec.col, spec.allowed);
  end loop;
end $$;

alter table public.desk_triage_settings
  add column if not exists alert_recipient_roles text[]
    check (alert_recipient_roles <@ array['assignees', 'project_owner_pm', 'assigned_pm', 'all_pm', 'all_developers', 'admins']::text[]);
alter table public.desk_triage_settings
  add column if not exists alert_recipient_profile_ids uuid[] not null default '{}'
    check (cardinality(alert_recipient_profile_ids) <= 50);

commit;
