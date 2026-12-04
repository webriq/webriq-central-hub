-- Migration 197: Wiki working copy — edits to a PUBLISHED page stay private until published (task 408)
-- Depends on 149/151/152. Written, not applied by the agent (Allen applies). Idempotent.
--
-- Until now Save wrote straight into `wiki_pages.content_html`, so a saved edit to a published page
-- was instantly live. The per-user private draft row (`wiki_page_drafts`, migration 151, owner-only
-- RLS) becomes the working copy:
--   wiki_page_drafts.saved_at       null = silent autosave scratch; set = an explicit "Save changes".
--                                   A row with saved_at set IS the caller's working copy.
--   wiki_page_working_saves         private per-user history of explicit saves (owner-only RLS),
--                                   capped at 20 per (page, user) and pruned on publish.
--   wiki_save_working_copy()        security invoker — saves the caller's working copy WITHOUT
--                                   touching wiki_pages (no revision bump, no conflict check; the
--                                   base revision is only recorded so a later Publish can detect a
--                                   newer live revision).
--   wiki_publish_page()             security invoker — promotes the caller's working copy to the
--                                   live columns, conditional on `revision = p_base_revision`
--                                   (stale → P0409, same contract as wiki_save_page). `version`
--                                   bumps only on a draft/archived → published transition (task 399
--                                   semantics unchanged); `revision` always bumps; appends a
--                                   `publish` snapshot; deletes the caller's draft + working saves.
--   wiki_restore_revision()         on a PUBLISHED page it now restores into the working copy
--                                   (kind 'restore'); on any other page it behaves as before.
-- wiki_save_page() is unchanged: it still serves draft-page saves and status changes.
-- Errors: P0404 page/revision missing, P0405 no working copy to publish, P0409 stale base,
-- 42501 non-writer role.

-- Drafts → working copy --------------------------------------------------------------------------

alter table wiki_page_drafts add column if not exists saved_at timestamptz;

-- Private save history ---------------------------------------------------------------------------

create table if not exists wiki_page_working_saves (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references wiki_pages(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null default 'save' check (kind in ('save', 'restore')),
  title text not null,
  content_html text not null default '',
  tags text[] not null default '{}',
  base_revision int not null,
  created_at timestamptz not null default now()
);

create index if not exists wiki_page_working_saves_page_user_created_idx
  on wiki_page_working_saves(page_id, user_id, created_at desc);

alter table wiki_page_working_saves enable row level security;

drop policy if exists "wiki_page_working_saves_owner_all" on wiki_page_working_saves;
create policy "wiki_page_working_saves_owner_all"
  on wiki_page_working_saves for all to authenticated
  using (user_id = auth.uid() and get_my_role() in ('admin', 'super_admin', 'pm', 'developer'))
  with check (user_id = auth.uid() and get_my_role() in ('admin', 'super_admin', 'pm', 'developer'));

-- Save to the working copy -----------------------------------------------------------------------

create or replace function wiki_save_working_copy(
  p_page_id uuid,
  p_base_revision int,
  p_title text,
  p_content_html text,
  p_tags text[] default null,
  p_kind text default 'save'
)
returns wiki_pages
language plpgsql security invoker
set search_path = public
as $$
declare
  page wiki_pages;
  keep_tags text[];
begin
  if coalesce(get_my_role(), '') not in ('admin', 'super_admin', 'pm', 'developer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Runs under the caller's wiki_pages RLS: a hidden draft page reads as "not found".
  select * into page from wiki_pages where id = p_page_id;
  if page.id is null then
    raise exception 'page not found' using errcode = 'P0404';
  end if;

  -- A legacy snapshot restore passes null tags: keep the caller's draft tags, else the page's.
  select d.tags into keep_tags from wiki_page_drafts d where d.page_id = p_page_id and d.user_id = auth.uid();
  keep_tags := coalesce(p_tags, keep_tags, page.tags);

  insert into wiki_page_drafts (page_id, user_id, title, content_html, tags, base_revision, saved_at)
  values (p_page_id, auth.uid(), p_title, coalesce(p_content_html, ''), keep_tags, p_base_revision, now())
  on conflict (page_id, user_id) do update set
    title = excluded.title,
    content_html = excluded.content_html,
    tags = excluded.tags,
    base_revision = excluded.base_revision,
    saved_at = now();

  insert into wiki_page_working_saves (page_id, user_id, kind, title, content_html, tags, base_revision)
  values (p_page_id, auth.uid(), p_kind, p_title, coalesce(p_content_html, ''), keep_tags, p_base_revision);

  -- Cap: keep the newest 20 private saves per (page, user).
  delete from wiki_page_working_saves
  where page_id = p_page_id and user_id = auth.uid()
    and id not in (
      select id from wiki_page_working_saves
      where page_id = p_page_id and user_id = auth.uid()
      order by created_at desc, id desc
      limit 20
    );

  return page;
end;
$$;

grant execute on function wiki_save_working_copy(uuid, int, text, text, text[], text) to authenticated;

-- Publish the working copy -----------------------------------------------------------------------

create or replace function wiki_publish_page(p_page_id uuid, p_base_revision int)
returns wiki_pages
language plpgsql security invoker
set search_path = public
as $$
declare
  d wiki_page_drafts;
  saved wiki_pages;
begin
  if coalesce(get_my_role(), '') not in ('admin', 'super_admin', 'pm', 'developer') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if not exists (select 1 from wiki_pages where id = p_page_id) then
    raise exception 'page not found' using errcode = 'P0404';
  end if;

  select * into d from wiki_page_drafts
  where page_id = p_page_id and user_id = auth.uid() and saved_at is not null;
  if d.page_id is null then
    raise exception 'no working copy to publish' using errcode = 'P0405';
  end if;

  -- RHS column references read the pre-update row: `version` bumps only on a transition into
  -- published (task 399 semantics), `revision` always bumps (task 402 concurrency token).
  update wiki_pages set
    title = d.title,
    content_html = d.content_html,
    tags = d.tags,
    status = 'published',
    version = case when status <> 'published' then version + 1 else version end,
    revision = revision + 1,
    updated_by = auth.uid()
  where id = p_page_id and revision = p_base_revision
  returning * into saved;

  if saved.id is null then
    raise exception 'revision conflict' using errcode = 'P0409';
  end if;

  insert into wiki_page_versions (page_id, version, revision, kind, title, content_html, tags, status, edited_by)
  values (saved.id, saved.version, saved.revision, 'publish', saved.title, saved.content_html, saved.tags, saved.status, auth.uid());

  delete from wiki_page_drafts where page_id = p_page_id and user_id = auth.uid();
  delete from wiki_page_working_saves where page_id = p_page_id and user_id = auth.uid();

  return saved;
end;
$$;

grant execute on function wiki_publish_page(uuid, int) to authenticated;

-- Restore targets the working copy on a published page --------------------------------------------

create or replace function wiki_restore_revision(p_page_id uuid, p_revision_id uuid, p_base_revision int)
returns wiki_pages
language plpgsql security invoker
set search_path = public
as $$
declare
  snap wiki_page_versions;
  page wiki_pages;
  snap_tags text[];
begin
  select * into snap from wiki_page_versions where id = p_revision_id and page_id = p_page_id;
  if snap.id is null then
    raise exception 'revision not found' using errcode = 'P0404';
  end if;

  -- Pre-151 (legacy, revision null) snapshots never recorded tags — keep the current tags for those.
  snap_tags := case when snap.revision is null then null else snap.tags end;

  select * into page from wiki_pages where id = p_page_id;

  if page.status = 'published' then
    return wiki_save_working_copy(p_page_id, p_base_revision, snap.title, snap.content_html, snap_tags, 'restore');
  end if;

  -- Status/version untouched: a restore brings back content, it doesn't (un)publish.
  return wiki_save_page(p_page_id, p_base_revision, snap.title, snap.content_html, snap_tags, null, 'restore', snap.id);
end;
$$;

grant execute on function wiki_restore_revision(uuid, uuid, int) to authenticated;
