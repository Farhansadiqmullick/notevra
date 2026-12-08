-- ============================================================================
-- Comments on a block: every active member of the page's project may comment, guests included.
-- ============================================================================

create table public.comments (
  id          text primary key,
  note_id     text not null references public.notes (id) on delete cascade,
  block_id    text not null,
  author_id   uuid not null references auth.users (id) on delete cascade,
  author_name text not null default '',
  author_role text not null default 'member',
  body        text not null check (char_length(body) between 1 and 4000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- one page's comments, newest change first, is the only read the app makes
create index comments_note_updated_idx on public.comments (note_id, updated_at);

-- Who, when and where come from the server; the client only sends the words and a delete.
create or replace function public.comments_stamp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ws text;
begin
  if tg_op = 'INSERT' then
    select n.workspace_id into ws from public.notes n where n.id = new.note_id;
    new.author_id := auth.uid();
    new.author_name := coalesce(
      (select nullif(trim(p.display_name), '') from public.profiles p where p.user_id = auth.uid()), 'Someone');
    new.author_role := coalesce(
      (select m.role from public.workspace_members m
        where m.workspace_id = ws and m.user_id = auth.uid() and m.membership = 'active'), 'member');
    new.created_at := now();
    new.updated_at := now();
    new.deleted_at := case when new.deleted_at is null then null else now() end;
    return new;
  end if;

  new.id := old.id;
  new.note_id := old.note_id;
  new.block_id := old.block_id;
  new.author_id := old.author_id;
  new.author_name := old.author_name;
  new.author_role := old.author_role;
  new.created_at := old.created_at;
  if new.body is distinct from old.body and old.author_id is distinct from auth.uid() then
    raise exception 'permission denied: only the author can edit a comment' using errcode = '42501';
  end if;
  -- a deleted comment stays deleted, so an offline edit can't bring it back
  if old.deleted_at is not null then
    new.body := old.body;
    new.deleted_at := old.deleted_at;
  elsif new.deleted_at is not null then
    new.deleted_at := now();
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger comments_stamp
  before insert or update on public.comments
  for each row execute function public.comments_stamp();

-- The page's project, read through the page, so a page moved to another project takes its comments along.
create or replace function public.comment_workspace(n text)
returns text
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select workspace_id from public.notes where id = n;
$$;

alter table public.comments enable row level security;

create policy comments_read on public.comments
  for select using (public.is_member(public.comment_workspace(note_id)));

create policy comments_add on public.comments
  for insert with check (author_id = auth.uid() and public.is_member(public.comment_workspace(note_id)));

-- the author edits or deletes; an admin may only delete (the trigger refuses their edits)
create policy comments_change on public.comments
  for update
  using (
    public.is_member(public.comment_workspace(note_id))
    and (author_id = auth.uid() or public.is_workspace_admin(public.comment_workspace(note_id)))
  )
  with check (
    public.is_member(public.comment_workspace(note_id))
    and (author_id = auth.uid() or public.is_workspace_admin(public.comment_workspace(note_id)))
  );

revoke all on public.comments from public, anon, authenticated;
grant select on public.comments to authenticated;
grant insert (id, note_id, block_id, body, deleted_at) on public.comments to authenticated;
-- upsert names every column it sent in its SET list; the trigger keeps the immutable ones as they were
grant update (id, note_id, block_id, body, deleted_at) on public.comments to authenticated;

revoke execute on function public.comment_workspace(text) from public, anon;
grant execute on function public.comment_workspace(text) to authenticated;
