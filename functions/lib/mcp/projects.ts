// Project tools for MCP: move a page between projects, list a project's members, add a comment.
import type { SupabaseClient } from '@supabase/supabase-js';
import { push, fail, listProjects, NotevraError, ConflictError, type Role } from './notevra';

/** The app's id for a page's general thread (src/services/comment.service.ts PAGE_THREAD). */
export const PAGE_THREAD = 'page';

interface NoteRow {
  id: string; workspace_id: string; title: string; type: string; properties: Record<string, unknown> | null;
  archived: boolean; favorite: boolean; version: number; deleted_at: string | null;
}

async function readPage(db: SupabaseClient, id: string): Promise<NoteRow> {
  const { data, error } = await db.from('notes')
    .select('id, workspace_id, title, type, properties, archived, favorite, version, deleted_at').eq('id', id).maybeSingle();
  if (error) fail('Couldn’t read the page', error);
  const n = data as NoteRow | null;
  if (!n || n.deleted_at) throw new NotevraError('No such page, or you can’t see it.');
  return n;
}

/**
 * Move a page to another project. The database applies the app's rule: a page can only leave a
 * space nobody else is in, and you must be able to write in the destination.
 */
export async function movePage(db: SupabaseClient, device: string, pageId: string, toProjectId: string): Promise<{ title: string }> {
  for (let attempt = 0; ; attempt++) {
    const n = await readPage(db, pageId);
    if (n.workspace_id === toProjectId) throw new NotevraError('The page is already in that project.');
    try {
      await push(db, device, [{
        id: crypto.randomUUID(), entity: 'note', entityId: pageId, type: 'UpdateNote', version: n.version + 1, base: n.version,
        payload: { workspace_id: toProjectId, title: n.title, type: n.type, properties: n.properties ?? {}, archived: n.archived, favorite: n.favorite },
      }]);
      return { title: n.title };
    } catch (e) {
      if (e instanceof ConflictError && attempt === 0) continue;
      throw e;
    }
  }
}

export interface Member { id: string; name: string; role: Role; isMe: boolean }

/** The active members of a project, admins first. */
export async function listMembers(db: SupabaseClient, projectId: string, me: string): Promise<Member[]> {
  const rows = await db.from('workspace_members').select('user_id, role').eq('workspace_id', projectId).eq('membership', 'active');
  if (rows.error) fail('Couldn’t read the members', rows.error);
  const list = rows.data as { user_id: string; role: Role }[];
  if (!list.length) return [];
  const profiles = await db.from('profiles').select('user_id, display_name').in('user_id', list.map((r) => r.user_id));
  if (profiles.error) fail('Couldn’t read the members', profiles.error);
  const nameOf = new Map((profiles.data as { user_id: string; display_name: string | null }[]).map((p) => [p.user_id, (p.display_name ?? '').trim()]));
  const order: Record<Role, number> = { admin: 0, member: 1, guest: 2 };
  return list
    .map((r) => ({ id: r.user_id, name: nameOf.get(r.user_id) || 'Someone', role: r.role, isMe: r.user_id === me }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name));
}

/**
 * Comment on a line of a project page, or on the page as a whole. The server stamps who, when and
 * their role. Personal pages have no comments in the app, so they're refused here too.
 */
export async function addComment(
  db: SupabaseClient, userId: string, input: { pageId: string; lineId?: string; text: string },
): Promise<{ title: string }> {
  const n = await readPage(db, input.pageId);
  const space = (await listProjects(db, userId)).find((p) => p.id === n.workspace_id);
  if (space?.kind === 'personal') throw new NotevraError('Personal pages have no comments. Comments are for project pages.');

  if (input.lineId) {
    const { data, error } = await db.from('blocks').select('id, note_id, deleted_at').eq('id', input.lineId).maybeSingle();
    if (error) fail('Couldn’t read the line', error);
    const b = data as { note_id: string; deleted_at: string | null } | null;
    if (!b || b.deleted_at || b.note_id !== input.pageId) throw new NotevraError('No such line on that page.');
  }

  const { error } = await db.from('comments').insert({
    id: crypto.randomUUID(), note_id: input.pageId, block_id: input.lineId ?? PAGE_THREAD, body: input.text,
  });
  if (error) fail('Notevra refused the comment', error);
  return { title: n.title };
}
