// Archive and Trash for the MCP tools. Nothing here deletes forever: Delete sets deleted_at, as the
// app's own delete, and restoreTask / restorePage bring things back.
import type { SupabaseClient } from '@supabase/supabase-js';
import { push, fail, NotevraError, ConflictError, type Op } from './notevra';

interface BlockRow {
  id: string; note_id: string; parent_block: string | null; position: number; type: string;
  text: string | null; checked: boolean; props: Record<string, unknown> | null; version: number; deleted_at: string | null;
}
interface NoteRow {
  id: string; workspace_id: string; title: string; type: string; properties: Record<string, unknown> | null;
  archived: boolean; favorite: boolean; version: number; deleted_at: string | null;
}

const BLOCK_COLUMNS = 'id, note_id, parent_block, position, type, text, checked, props, version, deleted_at';
const NOTE_COLUMNS = 'id, workspace_id, title, type, properties, archived, favorite, version, deleted_at';

/** Run a save, reading again and retrying once if someone changed the same thing at that moment. */
async function once<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } catch (e) {
    if (e instanceof ConflictError) return body();
    throw e;
  }
}

const blockPayload = (b: BlockRow, extra: Record<string, unknown> = {}) => ({
  note_id: b.note_id, parent_block: b.parent_block, position: b.position, type: b.type,
  text: b.text, checked: b.checked, props: b.props ?? {}, ...extra,
});
const notePayload = (n: NoteRow, extra: Record<string, unknown> = {}) => ({
  workspace_id: n.workspace_id, title: n.title, type: n.type, properties: n.properties ?? {},
  archived: n.archived, favorite: n.favorite, ...extra,
});

async function readTask(db: SupabaseClient, id: string): Promise<BlockRow> {
  const { data, error } = await db.from('blocks').select(BLOCK_COLUMNS).eq('id', id).maybeSingle();
  if (error) fail('Couldn’t read the task', error);
  const b = data as BlockRow | null;
  if (!b || b.deleted_at) throw new NotevraError('No such task, or you can’t see it.');
  if (b.type !== 'task') throw new NotevraError('That id is a line of text, not a task.');
  return b;
}

async function readPage(db: SupabaseClient, id: string): Promise<NoteRow> {
  const { data, error } = await db.from('notes').select(NOTE_COLUMNS).eq('id', id).maybeSingle();
  if (error) fail('Couldn’t read the page', error);
  const n = data as NoteRow | null;
  if (!n) throw new NotevraError('No such page, or you can’t see it.');
  if (n.deleted_at) throw new NotevraError('That page is already in the Trash.');
  return n;
}

/** Archive a task on an Archive page, or bring it back. Returns the task's text. */
export async function setTaskArchived(db: SupabaseClient, device: string, id: string, archived: boolean): Promise<string> {
  return once(async () => {
    const b = await readTask(db, id);
    const page = await readPage(db, b.note_id);
    if (page.type !== 'archive') {
      throw new NotevraError('Only items on an Archive page can be archived. On Blank and Planning pages, tick the task done or delete it.');
    }
    const props = { ...(b.props ?? {}) };
    if (archived) props.archived = 1;
    else delete props.archived;
    await push(db, device, [{ id: crypto.randomUUID(), entity: 'block', entityId: id, type: 'UpdateBlock', version: b.version + 1, payload: blockPayload({ ...b, props }) }]);
    return b.text ?? '';
  });
}

/** Delete a task with its subtasks. Returns how many tasks went. */
export async function deleteTask(db: SupabaseClient, device: string, id: string): Promise<{ text: string; count: number }> {
  return once(async () => {
    const top = await readTask(db, id);
    const { data, error } = await db.from('blocks').select(BLOCK_COLUMNS).eq('note_id', top.note_id).is('deleted_at', null);
    if (error) fail('Couldn’t read the page', error);
    const rows = data as BlockRow[];

    // the task and everything nested under it, so no subtask is left without its parent
    const gone = new Set([top.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const r of rows) if (r.parent_block && gone.has(r.parent_block) && !gone.has(r.id)) { gone.add(r.id); grew = true; }
    }
    const at = Date.now(); // the app sends deletedAt in ms
    const ops: Op[] = rows.filter((r) => gone.has(r.id)).map((r) => ({
      id: crypto.randomUUID(), entity: 'block', entityId: r.id, type: 'DeleteBlock', version: r.version + 1,
      payload: blockPayload(r, { deleted_at: at }),
    }));
    await push(db, device, ops);
    return { text: top.text ?? '', count: ops.length };
  });
}

/** Archive a page, or bring it back. Returns the page title. */
export async function setPageArchived(db: SupabaseClient, device: string, id: string, archived: boolean): Promise<string> {
  return once(async () => {
    const n = await readPage(db, id);
    await push(db, device, [{ id: crypto.randomUUID(), entity: 'note', entityId: id, type: 'UpdateNote', version: n.version + 1, payload: notePayload(n, { archived }) }]);
    return n.title;
  });
}

/** Bring back a deleted task, with the subtasks that were deleted along with it. */
export async function restoreTask(db: SupabaseClient, device: string, id: string): Promise<{ text: string; count: number }> {
  return once(async () => {
    const { data, error } = await db.from('blocks').select(BLOCK_COLUMNS).eq('id', id).maybeSingle();
    if (error) fail('Couldn’t read the task', error);
    const top = data as BlockRow | null;
    if (!top) throw new NotevraError('No such task, or you can’t see it.');
    if (!top.deleted_at) throw new NotevraError('That task isn’t deleted.');

    // its subtasks went in the same save, so they carry the same deleted_at
    const same = await db.from('blocks').select(BLOCK_COLUMNS).eq('note_id', top.note_id).eq('deleted_at', top.deleted_at);
    if (same.error) fail('Couldn’t read the page', same.error);
    const rows = same.data as BlockRow[];
    const back = new Set([top.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const r of rows) if (r.parent_block && back.has(r.parent_block) && !back.has(r.id)) { back.add(r.id); grew = true; }
    }
    const ops: Op[] = rows.filter((r) => back.has(r.id)).map((r) => ({
      id: crypto.randomUUID(), entity: 'block', entityId: r.id, type: 'RestoreBlock', version: r.version + 1,
      payload: blockPayload(r, { deleted_at: null }),
    }));
    await push(db, device, ops);
    return { text: top.text ?? '', count: ops.length };
  });
}

/** Bring a page back from the Trash. In a shared project only an admin may; the database says so if not. */
export async function restorePage(db: SupabaseClient, device: string, id: string): Promise<string> {
  return once(async () => {
    const { data, error } = await db.from('notes').select(NOTE_COLUMNS).eq('id', id).maybeSingle();
    if (error) fail('Couldn’t read the page', error);
    const n = data as NoteRow | null;
    if (!n) throw new NotevraError('No such page, or you can’t see it.');
    if (!n.deleted_at) throw new NotevraError('That page isn’t in the Trash.');
    await push(db, device, [{ id: crypto.randomUUID(), entity: 'note', entityId: id, type: 'RestoreNote', version: n.version + 1, payload: notePayload(n, { deleted_at: null }) }]);
    return n.title;
  });
}

/** Move a page to the Trash. In a shared project only an admin may; the database says so if not. */
export async function deletePage(db: SupabaseClient, device: string, id: string): Promise<string> {
  return once(async () => {
    const n = await readPage(db, id);
    await push(db, device, [{ id: crypto.randomUUID(), entity: 'note', entityId: id, type: 'DeleteNote', version: n.version + 1, payload: notePayload(n, { deleted_at: Date.now() }) }]);
    return n.title;
  });
}
