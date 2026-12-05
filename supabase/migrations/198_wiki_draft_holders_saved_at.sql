-- Migration 198: wiki_page_draft_holders() also returns saved_at (task 552, follow-up to 408)
-- Depends on 151/152/197. Written, not applied by the agent (Allen applies). Idempotent.
--
-- `saved_at` (migration 197) is set on a draft row once its owner explicitly saves it as a working
-- copy; null = autosave scratch only. Exposing it lets the presence bar say "has unpublished
-- changes" vs "has an unsaved draft". It is the ONLY new column — still no content, only who/when.
--
-- A function's RETURNS TABLE can't change under `create or replace`, hence drop + recreate. The
-- body is 152's, unchanged apart from the new column: security definer, `set search_path`, the
-- role gate and the draft-visibility re-check (definer bypasses wiki_pages RLS). The ACL is
-- restored explicitly; 151 had only `grant execute … to authenticated` and no revoke, so
-- nothing else needs re-applying.

begin;

-- Guard: 198 reads wiki_page_drafts.saved_at (added by 197). Run without 197 — or statement by
-- statement — the drop below would delete the function and the create would then fail. The whole
-- file is one transaction, so a failed guard rolls everything back and the function survives.
do $$ begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'wiki_page_drafts' and column_name = 'saved_at'
  ) then
    raise exception 'Apply migration 197 before 198 (wiki_page_drafts.saved_at missing)';
  end if;
end $$;

drop function if exists wiki_page_draft_holders(uuid);

create function wiki_page_draft_holders(p_page_id uuid)
returns table (user_id uuid, full_name text, email text, updated_at timestamptz, base_revision int, saved_at timestamptz)
language sql stable security definer
set search_path = public
as $$
  select d.user_id, p.full_name, u.email::text, d.updated_at, d.base_revision, d.saved_at
  from wiki_page_drafts d
  join profiles p on p.id = d.user_id
  left join auth.users u on u.id = d.user_id
  where d.page_id = p_page_id
    and d.user_id <> auth.uid()
    and get_my_role() in ('admin', 'super_admin', 'pm', 'developer', 'hr')
    and exists (
      select 1 from wiki_pages w
      where w.id = p_page_id and (w.status <> 'draft' or can_see_wiki_draft(w.created_by))
    )
  order by d.updated_at desc;
$$;

grant execute on function wiki_page_draft_holders(uuid) to authenticated;

commit;
