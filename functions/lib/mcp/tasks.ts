// Tasks for the MCP tools: list, create, edit, tick and assign. A task is a block of type `task`;
// done is `checked`, and due ('YYYY-MM-DD'), priority and assignee live in `props`, as the app keeps them.
import type { SupabaseClient } from '@supabase/supabase-js';
import { push, fail, NotevraError, ConflictError, type Op } from './notevra';

export const PRIORITIES = ['high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface Assignee { id: string; name: string; initials: string }

export interface Task {
  id: string;
  pageId: string;
  pageTitle: string;
  projectId: string;
  parentId: string | null;
  text: string;
  done: boolean;
  due?: string;
  priority?: Priority;
  assignee?: string;
  archived: boolean;
}

export interface BlockRow {
  id: string;
  note_id: string;
  parent_block: string | null;
  position: number;
  type: string;
  text: string | null;
  checked: boolean;
  props: Record<string, unknown> | null;
  version: number;
  deleted_at: string | null;
}

export const BLOCK_COLUMNS = 'id, note_id, parent_block, position, type, text, checked, props, version, deleted_at';

/** Same as the app's initialsOf: first and last word, or the first two letters. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
  return (words[0] ?? '').slice(0, 2).toUpperCase();
}

function assigneeName(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (value && typeof value === 'object') {
    const a = value as { name?: string; initials?: string };
    return a.name?.trim() || a.initials?.trim() || undefined;
  }
  return undefined;
}

function toTask(b: BlockRow, note: { title: string; workspace_id: string }): Task {
  const p = b.props ?? {};
  return {
    id: b.id,
    pageId: b.note_id,
    pageTitle: note.title,
    projectId: note.workspace_id,
    parentId: b.parent_block,
    text: b.text ?? '',
    done: b.checked,
    due: typeof p.due === 'string' ? p.due : undefined,
    priority: PRIORITIES.includes(p.priority as Priority) ? (p.priority as Priority) : undefined,
    assignee: assigneeName(p.assignee),
    archived: p.archived === 1,
  };
}

export interface TaskFilter {
  projectId?: string;
  pageId?: string;
  status?: 'open' | 'done' | 'all';
  /** 'YYYY-MM-DD': tasks due on or before this day */
  dueBy?: string;
  /** only tasks assigned to this user id */
  assignedTo?: string;
  includeArchived?: boolean;
  /** just this one task */
  taskId?: string;
}

/** Tasks on pages you can see, oldest page order first. At most 200. */
export async function listTasks(db: SupabaseClient, f: TaskFilter = {}): Promise<Task[]> {
  let q = db
    .from('blocks')
    .select(`${BLOCK_COLUMNS}, notes!inner(title, workspace_id, deleted_at, archived)`)
    .eq('type', 'task')
    .is('deleted_at', null)
    .is('notes.deleted_at', null)
    .eq('notes.archived', false);
  if (f.taskId) q = q.eq('id', f.taskId);
  if (f.pageId) q = q.eq('note_id', f.pageId);
  if (f.projectId) q = q.eq('notes.workspace_id', f.projectId);
  if (f.status === 'open') q = q.eq('checked', false);
  if (f.status === 'done') q = q.eq('checked', true);
  if (f.dueBy) q = q.lte('props->>due', f.dueBy);
  if (f.assignedTo) q = q.eq('props->assignee->>id', f.assignedTo);
  const { data, error } = await q.order('note_id').order('position').limit(200);
  if (error) fail('Couldn’t read the tasks', error);

  // blocks → notes is many-to-one, so PostgREST embeds one object; the client's types guess an array
  return (data as unknown as (BlockRow & { notes: { title: string; workspace_id: string } })[])
    .map((b) => toTask(b, b.notes))
    .filter((t) => f.includeArchived || !t.archived);
}

async function readBlock(db: SupabaseClient, id: string): Promise<BlockRow> {
  const { data, error } = await db.from('blocks').select(BLOCK_COLUMNS).eq('id', id).maybeSingle();
  if (error) fail('Couldn’t read the task', error);
  const b = data as BlockRow | null;
  if (!b || b.deleted_at) throw new NotevraError('No such task, or you can’t see it.');
  if (b.type !== 'task') throw new NotevraError('That id is a line of text, not a task.');
  return b;
}

/** The full row as the app sends it: every device applies the same snapshot. */
export function payloadOf(b: Omit<BlockRow, 'version' | 'deleted_at'>): Record<string, unknown> {
  return { note_id: b.note_id, parent_block: b.parent_block, position: b.position, type: b.type, text: b.text, checked: b.checked, props: b.props ?? {} };
}

export interface TaskPatch {
  text?: string;
  done?: boolean;
  /** 'YYYY-MM-DD', or null to clear */
  due?: string | null;
  /** null to clear */
  priority?: Priority | null;
  /** null to unassign */
  assignee?: Assignee | null;
}

/** What the task looks like after the patch. Any edit brings an archived task back, as in the app. */
export function applyPatch(b: BlockRow, patch: TaskPatch): BlockRow {
  const props: Record<string, unknown> = { ...(b.props ?? {}) };
  const setProp = (k: string, v: unknown) => { if (v === null) delete props[k]; else if (v !== undefined) props[k] = v; };
  setProp('due', patch.due);
  setProp('priority', patch.priority);
  setProp('assignee', patch.assignee);
  delete props.archived; // core/editor archivedRevive: editing an archived task revives it
  return {
    ...b,
    text: patch.text ?? b.text,
    checked: patch.done ?? b.checked,
    props,
  };
}

/** Change a task. Retries once if someone changed it at the same moment. */
export async function updateTask(db: SupabaseClient, device: string, id: string, patch: TaskPatch): Promise<Task> {
  for (let attempt = 0; ; attempt++) {
    const before = await readBlock(db, id);
    const after = applyPatch(before, patch);
    try {
      await push(db, device, [{ id: crypto.randomUUID(), entity: 'block', entityId: id, type: 'UpdateBlock', version: before.version + 1, payload: payloadOf(after) }]);
    } catch (e) {
      if (e instanceof ConflictError && attempt === 0) continue;
      throw e;
    }
    const note = await db.from('notes').select('title, workspace_id').eq('id', after.note_id).single();
    return toTask(after, (note.data as { title: string; workspace_id: string }) ?? { title: '', workspace_id: '' });
  }
}

/** Add a task at the end of a page, or under another task as a subtask. */
export async function createTask(
  db: SupabaseClient,
  device: string,
  input: { pageId: string; text: string; parentId?: string; due?: string; priority?: Priority; assignee?: Assignee },
): Promise<Task> {
  const note = await db.from('notes').select('title, workspace_id, deleted_at').eq('id', input.pageId).maybeSingle();
  if (note.error) fail('Couldn’t read the page', note.error);
  const n = note.data as { title: string; workspace_id: string; deleted_at: string | null } | null;
  if (!n || n.deleted_at) throw new NotevraError('No such page, or you can’t see it.');

  if (input.parentId) {
    const parent = await readBlock(db, input.parentId);
    if (parent.note_id !== input.pageId) throw new NotevraError('That parent task is on another page.');
  }

  // after the last sibling, so it shows at the bottom
  let siblings = db.from('blocks').select('position').eq('note_id', input.pageId).is('deleted_at', null);
  siblings = input.parentId ? siblings.eq('parent_block', input.parentId) : siblings.is('parent_block', null);
  const last = await siblings.order('position', { ascending: false }).limit(1);
  if (last.error) fail('Couldn’t read the page', last.error);
  const position = ((last.data as { position: number }[])[0]?.position ?? 0) + 1;

  const props: Record<string, unknown> = {};
  if (input.due) props.due = input.due;
  if (input.priority) props.priority = input.priority;
  if (input.assignee) props.assignee = input.assignee;

  const row: BlockRow = {
    id: crypto.randomUUID(), note_id: input.pageId, parent_block: input.parentId ?? null, position,
    type: 'task', text: input.text, checked: false, props, version: 1, deleted_at: null,
  };
  const op: Op = { id: crypto.randomUUID(), entity: 'block', entityId: row.id, type: 'CreateBlock', version: 1, payload: payloadOf(row) };
  await push(db, device, [op]);
  return toTask(row, n);
}

/**
 * The person to assign: matched by name among the active members of the task's project.
 * `me` is the token's owner. Throws with the names to choose from when nothing or several match.
 */
export async function findAssignee(db: SupabaseClient, projectId: string, who: string, me: string): Promise<Assignee> {
  const rows = await db.from('workspace_members').select('user_id').eq('workspace_id', projectId).eq('membership', 'active');
  if (rows.error) fail('Couldn’t read the project’s members', rows.error);
  const ids = (rows.data as { user_id: string }[]).map((r) => r.user_id);
  const profiles = await db.from('profiles').select('user_id, display_name').in('user_id', ids);
  if (profiles.error) fail('Couldn’t read the project’s members', profiles.error);
  const people = (profiles.data as { user_id: string; display_name: string | null }[])
    .map((p) => ({ id: p.user_id, name: (p.display_name ?? '').trim() }))
    .filter((p) => p.name);

  const want = who.trim().toLowerCase();
  const pick = (p: { id: string; name: string }): Assignee => ({ id: p.id, name: p.name, initials: initialsOf(p.name) });
  if (want === 'me' || want === 'myself') {
    const self = people.find((p) => p.id === me);
    if (self) return pick(self);
  }
  const exact = people.filter((p) => p.name.toLowerCase() === want);
  if (exact.length === 1) return pick(exact[0]!);
  const partial = people.filter((p) => p.name.toLowerCase().includes(want));
  if (partial.length === 1) return pick(partial[0]!);

  const names = people.map((p) => p.name).join(', ') || 'nobody yet';
  throw new NotevraError(
    partial.length > 1
      ? `“${who}” matches more than one person: ${partial.map((p) => p.name).join(', ')}. Use the full name.`
      : `Nobody called “${who}” is in this project. Members: ${names}.`,
  );
}

/** One task as a line an agent can read. */
export function taskLine(t: Task): string {
  const bits = [
    t.due && `due ${t.due}`,
    t.priority && `${t.priority} priority`,
    t.assignee && `for ${t.assignee}`,
    t.archived && 'archived',
  ].filter(Boolean);
  return `- [${t.done ? 'x' : ' '}] ${t.text}${bits.length ? ` (${bits.join(', ')})` : ''} · on “${t.pageTitle}” · task id ${t.id}`;
}
