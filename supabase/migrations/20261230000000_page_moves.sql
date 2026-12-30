-- 0027 — moving a page out of a shared project needs a yes from another admin or member of it.

create table public.page_moves (
  id             uuid        primary key default gen_random_uuid(),
  note_id        text        not null references public.notes (id) on delete cascade,
  from_workspace text        not null references public.workspaces (id) on delete cascade,
  to_workspace   text        not null references public.workspaces (id) on delete cascade,
  requested_by   uuid        not null references auth.users (id) on delete cascade,
  status         text        not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  answered_by    uuid        references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  answered_at    timestamptz
);

-- one open request per page
create unique index page_moves_pending_idx on public.page_moves (note_id) where status = 'pending';

-- read and written only through the functions below
alter table public.page_moves enable row level security;
revoke all on public.page_moves from anon, authenticated;

alter table public.notifications
  drop constraint notifications_kind_check,
  add constraint notifications_kind_check
    check (kind in ('invite_received', 'invite_accepted', 'invite_declined', 'restore_requested',
                    'move_requested', 'move_approved', 'move_declined')),
  add column move_id           uuid references public.page_moves (id) on delete cascade,
  add column to_workspace_name text not null default '',
  add column copy_claimed_at   timestamptz;

create index notifications_move_idx on public.notifications (move_id) where move_id is not null;

create or replace function public.can_user_write(ws text, who uuid)
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = who and m.membership = 'active' and m.role in ('admin', 'member')
  );
$$;
revoke execute on function public.can_user_write(text, uuid) from public, anon, authenticated;

-- Moves the page and tells both projects. Internal: callers check who may do it.
create or replace function public.move_page_now(n text, to_ws text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  -- not a real device, so every device pulls these, the approver's included
  device constant text := 'server:page-move';
begin
  perform pg_advisory_xact_lock(hashtext('public.sync_push'));

  -- Logged before the update: the log stamps its space from the page row, so the old project gets it.
  -- Not PurgeNote, which would let the image API delete the page's images.
  insert into public.sync_ops (device_id, entity, entity_id, type, payload, version)
  select device, 'note', x.id, 'MoveNoteOut', jsonb_build_object('workspace_id', to_ws), x.version
  from public.notes x where x.id = n;

  update public.notes set workspace_id = to_ws, version = version + 1 where id = n;

  insert into public.sync_ops (device_id, entity, entity_id, type, payload, version)
  select device, 'note', x.id, 'CreateNote',
         jsonb_build_object(
           'workspace_id', x.workspace_id, 'title', x.title, 'type', x.type,
           'properties', x.properties, 'archived', x.archived, 'favorite', x.favorite,
           'deleted_at', x.deleted_at),
         x.version
  from public.notes x where x.id = n;

  insert into public.sync_ops (device_id, entity, entity_id, type, payload, version)
  select device, 'block', b.id, 'CreateBlock',
         jsonb_build_object(
           'note_id', b.note_id, 'parent_block', b.parent_block, 'position', b.position,
           'type', b.type, 'text', b.text, 'checked', b.checked, 'props', b.props,
           'deleted_at', b.deleted_at),
         b.version
  from public.blocks b where b.note_id = n
  order by b.parent_block nulls first, b.position;
end;
$$;
revoke execute on function public.move_page_now(text, text) from public, anon, authenticated;

-- Returns sent | moved | already_asked | not_allowed | not_found. Moves at once when nobody else could answer.
create or replace function public.request_page_move(n text, to_ws text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me        uuid := auth.uid();
  from_ws   text;
  title     text;
  from_name text;
  to_name   text;
  my_name   text;
  move      uuid;
begin
  select x.workspace_id, x.title into from_ws, title
  from public.notes x where x.id = n and x.deleted_at is null
  for update;
  if from_ws is null or not public.is_member(from_ws) then
    return 'not_found';
  end if;
  select w.name into to_name from public.workspaces w where w.id = to_ws;
  if to_name is null or to_ws = from_ws
     or not public.can_user_write(from_ws, me) or not public.can_user_write(to_ws, me) then
    return 'not_allowed';
  end if;
  if exists (select 1 from public.page_moves p where p.note_id = n and p.status = 'pending') then
    return 'already_asked';
  end if;

  if not exists (
    select 1 from public.workspace_members m
    where m.workspace_id = from_ws and m.user_id <> me and m.membership = 'active' and m.role in ('admin', 'member')
  ) then
    perform public.move_page_now(n, to_ws);
    return 'moved';
  end if;

  select w.name into from_name from public.workspaces w where w.id = from_ws;
  select nullif(p.display_name, '') into my_name from public.profiles p where p.user_id = me;

  insert into public.page_moves (note_id, from_workspace, to_workspace, requested_by)
  values (n, from_ws, to_ws, me) returning id into move;

  insert into public.notifications
    (user_id, kind, workspace_id, actor_name, actor_id, workspace_name, to_workspace_name, note_id, note_title, move_id)
  select m.user_id, 'move_requested', from_ws, coalesce(my_name, 'Someone'), me, coalesce(from_name, ''), to_name,
         n, coalesce(title, ''), move
  from public.workspace_members m
  where m.workspace_id = from_ws and m.user_id <> me and m.membership = 'active' and m.role in ('admin', 'member');

  return 'sent';
end;
$$;

-- The first answer counts. Returns approved | declined | cancelled | already_answered | not_allowed | not_found.
create or replace function public.answer_page_move(move uuid, approve boolean)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me      uuid := auth.uid();
  p       public.page_moves;
  note    public.notes;
  outcome text;
  my_name text;
begin
  select * into p from public.page_moves x where x.id = move for update;
  if p.id is null or not public.is_member(p.from_workspace) then
    return 'not_found';
  end if;
  if p.requested_by = me or not public.can_user_write(p.from_workspace, me) then
    return 'not_allowed';
  end if;
  if p.status <> 'pending' then
    return 'already_answered';
  end if;

  select * into note from public.notes x where x.id = p.note_id for update;
  if approve is not true then
    outcome := 'declined';
  elsif note.deleted_at is not null or note.workspace_id <> p.from_workspace
     or not public.can_user_write(p.from_workspace, p.requested_by)
     or not public.can_user_write(p.to_workspace, p.requested_by) then
    -- things changed since it was asked: the page is gone, or the asker lost access
    outcome := 'cancelled';
  else
    outcome := 'approved';
    perform public.move_page_now(p.note_id, p.to_workspace);
  end if;

  update public.page_moves set status = outcome, answered_by = me, answered_at = now() where id = move;
  delete from public.notifications x where x.move_id = move and x.kind = 'move_requested';

  if outcome <> 'cancelled' then
    select nullif(f.display_name, '') into my_name from public.profiles f where f.user_id = me;
    insert into public.notifications
      (user_id, kind, workspace_id, actor_name, actor_id, workspace_name, to_workspace_name, note_id, note_title, move_id)
    select p.requested_by, 'move_' || outcome, p.from_workspace, coalesce(my_name, 'Someone'), me,
           coalesce((select w.name from public.workspaces w where w.id = p.from_workspace), ''),
           coalesce((select w.name from public.workspaces w where w.id = p.to_workspace), ''),
           p.note_id, coalesce(note.title, ''), move;
  end if;

  return outcome;
end;
$$;

-- One device makes the asker's copy after a no. take = false hands it back when the copy failed.
create or replace function public.claim_move_copy(notification uuid, take boolean default true)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.notifications x
  set copy_claimed_at = case when take then now() end
  where x.id = notification and x.user_id = auth.uid() and x.kind = 'move_declined'
    and (x.copy_claimed_at is null) = take;
  return found;
end;
$$;

revoke execute on function public.request_page_move(text, text)   from public, anon;
revoke execute on function public.answer_page_move(uuid, boolean) from public, anon;
revoke execute on function public.claim_move_copy(uuid, boolean)  from public, anon;
grant execute on function public.request_page_move(text, text)   to authenticated;
grant execute on function public.answer_page_move(uuid, boolean) to authenticated;
grant execute on function public.claim_move_copy(uuid, boolean)  to authenticated;
