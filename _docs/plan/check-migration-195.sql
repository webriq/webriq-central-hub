-- Read-only check: are the two migration-195 files applied? SELECT only, no writes.
-- Paste into the Supabase SQL editor. One row per check: status = applied / NOT applied.

with checks as (
  -- 195_role_permissions.sql
  select 1 as n, '195_role_permissions' as file, 'table public.role_permissions' as item,
         to_regclass('public.role_permissions') is not null as ok,
         coalesce(to_regclass('public.role_permissions')::text, 'missing') as detail
  union all
  select 2, '195_role_permissions', 'table public.role_permissions_history',
         to_regclass('public.role_permissions_history') is not null,
         coalesce(to_regclass('public.role_permissions_history')::text, 'missing')
  union all
  select 3, '195_role_permissions', 'function public.my_permission(text)',
         to_regprocedure('public.my_permission(text)') is not null,
         coalesce(to_regprocedure('public.my_permission(text)')::text, 'missing')
  union all
  select 4, '195_role_permissions', 'function public.role_permissions_stamp()',
         to_regprocedure('public.role_permissions_stamp()') is not null,
         coalesce(to_regprocedure('public.role_permissions_stamp()')::text, 'missing')
  union all
  select 5, '195_role_permissions', 'function public.role_permissions_log()',
         to_regprocedure('public.role_permissions_log()') is not null,
         coalesce(to_regprocedure('public.role_permissions_log()')::text, 'missing')
  union all
  select 6, '195_role_permissions', 'triggers on role_permissions (expect 2)',
         (select count(*) from pg_trigger t
           where t.tgrelid = to_regclass('public.role_permissions')
             and not t.tgisinternal
             and t.tgname in ('role_permissions_stamp', 'role_permissions_log')) = 2,
         (select count(*) from pg_trigger t
           where t.tgrelid = to_regclass('public.role_permissions')
             and not t.tgisinternal
             and t.tgname in ('role_permissions_stamp', 'role_permissions_log'))::text || ' of 2'
  union all
  select 7, '195_role_permissions', 'seed rows in role_permissions (file seeds 105)',
         case when to_regclass('public.role_permissions') is null then false
              else (xpath('/row/c/text()', query_to_xml(
                'select count(*) as c from public.role_permissions', false, true, '')))[1]::text::int >= 105
         end,
         case when to_regclass('public.role_permissions') is null then 'table missing'
              else (xpath('/row/c/text()', query_to_xml(
                'select count(*) as c from public.role_permissions', false, true, '')))[1]::text || ' rows'
         end

  -- 195_translate_llm_layer.sql
  union all
  select 8, '195_translate_llm_layer', 'llm_config row orchestration_layer = translate',
         exists (select 1 from llm_config where orchestration_layer = 'translate'),
         coalesce((select 'model_id = ' || model_id || ', active = ' || coalesce(is_active::text, 'n/a')
                     from llm_config where orchestration_layer = 'translate' limit 1), 'no row')
  union all
  select 9, '195_translate_llm_layer', 'llm_config check constraint includes translate',
         exists (select 1 from pg_constraint
                  where conname = 'llm_config_orchestration_layer_check'
                    and pg_get_constraintdef(oid) like '%''translate''%'),
         coalesce((select case when pg_get_constraintdef(oid) like '%''translate''%'
                               then 'translate present' else 'constraint exists, no translate' end
                     from pg_constraint where conname = 'llm_config_orchestration_layer_check' limit 1),
                  'constraint missing')
  union all
  select 10, '195_translate_llm_layer', 'llm_invocation_logs check constraint includes translate',
         exists (select 1 from pg_constraint
                  where conname = 'llm_invocation_logs_orchestration_layer_check'
                    and pg_get_constraintdef(oid) like '%''translate''%'),
         coalesce((select case when pg_get_constraintdef(oid) like '%''translate''%'
                               then 'translate present' else 'constraint exists, no translate' end
                     from pg_constraint where conname = 'llm_invocation_logs_orchestration_layer_check' limit 1),
                  'constraint missing')
)
select n, file, item,
       case when ok then 'applied' else 'NOT applied' end as status,
       detail
from checks
order by n;
