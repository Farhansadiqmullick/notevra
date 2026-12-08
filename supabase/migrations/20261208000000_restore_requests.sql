-- 0022 — in a shared project only an admin restores a deleted page; anyone else may ask them to.

-- "Shared" means somebody else is active in the space; alone in it, you restore your own pages.
create or replace function public.notes_delete_admin_only()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- auth.uid() is null for service_role and migrations, which are not users.
  if old.deleted_at is null and new.deleted_at is not null
     and auth.uid() is not null
     and not public.is_workspace_admin(new.workspace_id) then
    raise exception 'only an admin can delete a page' using errcode = '42501';
  end if;
  -- worded "permission denied" so the app offers to undo it (src/core/sync/undoRejected.ts)
  if old.deleted_at is not null and new.deleted_at is null
     and auth.uid() is not null
     and not public.is_workspace_admin(new.workspace_id)
     and exists (
       select 1 from public.workspace_members m
       where m.workspace_id = new.workspace_id and m.user_id <> auth.uid() and m.membership = 'active'
     ) then
    raise exception 'permission denied: only an admin can restore a page in a shared project' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- A restore request names the page and who asked, so it can be answered and not sent twice.
alter table public.notifications
  drop constraint notifications_kind_check,
  add constraint notifications_kind_check
    check (kind in ('invite_received', 'invite_accepted', 'invite_declined', 'restore_requested')),
  add column note_id    text references public.notes (id) on delete cascade,
  add column note_title text not null default '',
  add column actor_id   uuid references auth.users (id) on delete set null;

create index notifications_note_idx on public.notifications (note_id) where note_id is not null;

-- Ask every admin of the page's space to restore it. Returns sent | already_asked | not_deleted | is_admin | not_found.
create or replace function public.request_restore(n text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  ws        text;
  title     text;
  gone_at   timestamptz;
  ws_name   text;
  from_name text;
begin
  select x.workspace_id, x.title, x.deleted_at into ws, title, gone_at from public.notes x where x.id = n;
  if ws is null or not public.is_member(ws) then
    return 'not_found';
  end if;
  if gone_at is null then
    return 'not_deleted';
  end if;
  if public.is_workspace_admin(ws) then
    return 'is_admin';
  end if;

  -- one open request per person per page; a read one may be asked again
  if exists (
    select 1 from public.notifications x
    where x.kind = 'restore_requested' and x.note_id = n and x.actor_id = auth.uid() and x.read_at is null
  ) then
    return 'already_asked';
  end if;

  select w.name into ws_name from public.workspaces w where w.id = ws;
  select coalesce(nullif(p.display_name, ''), 'Someone') into from_name from public.profiles p where p.user_id = auth.uid();

  insert into public.notifications (user_id, kind, workspace_id, actor_name, actor_id, workspace_name, note_id, note_title)
  select m.user_id, 'restore_requested', ws, coalesce(from_name, 'Someone'), auth.uid(), coalesce(ws_name, ''), n, coalesce(title, '')
  from public.workspace_members m
  where m.workspace_id = ws and m.role = 'admin' and m.membership = 'active';

  return 'sent';
end;
$$;

revoke execute on function public.request_restore(text) from public, anon;
grant execute on function public.request_restore(text) to authenticated;
