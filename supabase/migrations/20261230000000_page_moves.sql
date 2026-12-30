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

-- Moves the page and tells both projects. Internal: callers check who may do it and already hold the sync lock.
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
  -- the old project's log holds the page's text; earlier MoveNoteOut rows stay for devices that were offline
  delete from public.sync_ops o
  where o.workspace_id = (select x.workspace_id from public.notes x where x.id = n)
    and o.type <> 'MoveNoteOut'
    and ((o.entity = 'note' and o.entity_id = n)
      or (o.entity = 'block' and o.entity_id in (select b.id from public.blocks b where b.note_id = n)));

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

-- Puts an open request in the bell of everyone who can answer it and doesn't have it yet. Internal.
create or replace function public.notify_page_move(move uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.notifications
    (user_id, kind, workspace_id, actor_name, actor_id, workspace_name, to_workspace_name, note_id, note_title, move_id)
  select m.user_id, 'move_requested', p.from_workspace, coalesce(nullif(f.display_name, ''), 'Someone'), p.requested_by,
         coalesce(a.name, ''), coalesce(b.name, ''), p.note_id, coalesce(x.title, ''), p.id
  from public.page_moves p
  join public.notes x on x.id = p.note_id
  join public.workspaces a on a.id = p.from_workspace
  join public.workspaces b on b.id = p.to_workspace
  join public.workspace_members m on m.workspace_id = p.from_workspace and m.user_id <> p.requested_by
   and m.membership = 'active' and m.role in ('admin', 'member')
  left join public.profiles f on f.user_id = p.requested_by
  where p.id = move
    and not exists (
      select 1 from public.notifications y
      where y.move_id = move and y.user_id = m.user_id and y.kind = 'move_requested');
$$;
revoke execute on function public.notify_page_move(uuid) from public, anon, authenticated;

-- Closes an open request without an answer. Internal.
create or replace function public.close_page_move(move uuid)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.page_moves set status = 'cancelled', answered_at = now() where id = move;
  delete from public.notifications x where x.move_id = move and x.kind = 'move_requested';
$$;
revoke execute on function public.close_page_move(uuid) from public, anon, authenticated;

-- Returns sent | moved | waiting (mine) | already_asked (someone else's) | not_allowed | not_found.
-- Moves at once when nobody else could answer.
create or replace function public.request_page_move(n text, to_ws text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me         uuid := auth.uid();
  from_ws    text;
  waiting    public.page_moves;
  answerable boolean;
  move       uuid;
begin
  -- taken before any row lock, the same order as sync_push, or the two can deadlock
  perform pg_advisory_xact_lock(hashtext('public.sync_push'));

  select x.workspace_id into from_ws
  from public.notes x where x.id = n and x.deleted_at is null
  for update;
  if from_ws is null or not public.is_member(from_ws) then
    return 'not_found';
  end if;
  if to_ws is null or to_ws = from_ws
     or not public.can_user_write(from_ws, me) or not public.can_user_write(to_ws, me) then
    return 'not_allowed';
  end if;

  answerable := exists (
    select 1 from public.workspace_members m
    where m.workspace_id = from_ws and m.user_id <> me and m.membership = 'active' and m.role in ('admin', 'member')
  );

  select * into waiting from public.page_moves p where p.note_id = n and p.status = 'pending' for update;
  if waiting.id is not null then
    if not answerable or waiting.from_workspace <> from_ws
       or not public.can_user_write(from_ws, waiting.requested_by)
       or not public.can_user_write(waiting.to_workspace, waiting.requested_by) then
      -- nobody is left to answer it, or its asker lost access: this new request takes its place
      perform public.close_page_move(waiting.id);
    elsif waiting.requested_by = me then
      -- asked again: anyone new hears about it, and a day-old request comes back to the top of the bell
      delete from public.notifications x
      where x.move_id = waiting.id and x.kind = 'move_requested' and x.created_at < now() - interval '1 day';
      perform public.notify_page_move(waiting.id);
      return 'waiting';
    else
      return 'already_asked';
    end if;
  end if;

  if not answerable then
    perform public.move_page_now(n, to_ws);
    return 'moved';
  end if;

  insert into public.page_moves (note_id, from_workspace, to_workspace, requested_by)
  values (n, from_ws, to_ws, me) returning id into move;
  perform public.notify_page_move(move);
  return 'sent';
end;
$$;

-- The asker takes their open request back. False when they have none on this page.
create or replace function public.cancel_page_move(n text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  move uuid;
begin
  perform pg_advisory_xact_lock(hashtext('public.sync_push'));
  select p.id into move from public.page_moves p
  where p.note_id = n and p.status = 'pending' and p.requested_by = auth.uid();
  if move is null then
    return false;
  end if;
  perform public.close_page_move(move);
  return true;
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
  -- before any row lock, as in request_page_move
  perform pg_advisory_xact_lock(hashtext('public.sync_push'));

  select * into p from public.page_moves x where x.id = move for update;
  if p.id is null or not public.is_member(p.from_workspace) then
    return 'not_found';
  end if;
  if p.requested_by = me or not public.can_user_write(p.from_workspace, me) then
    return 'not_allowed';
  end if;
  if p.status <> 'pending' then
    return case when p.status = 'cancelled' then 'not_found' else 'already_answered' end;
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
revoke execute on function public.cancel_page_move(text)          from public, anon;
revoke execute on function public.answer_page_move(uuid, boolean) from public, anon;
revoke execute on function public.claim_move_copy(uuid, boolean)  from public, anon;
grant execute on function public.request_page_move(text, text)   to authenticated;
grant execute on function public.cancel_page_move(text)          to authenticated;
grant execute on function public.answer_page_move(uuid, boolean) to authenticated;
grant execute on function public.claim_move_copy(uuid, boolean)  to authenticated;
