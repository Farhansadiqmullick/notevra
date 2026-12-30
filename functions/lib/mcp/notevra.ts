// What the MCP tools do in Notevra: read and create projects and pages, as the token's owner.
//
// Reads go straight to the tables, where RLS shows only what the owner can see. Writes go through
// sync_push, the same function the app saves with: it checks the owner's role, logs the change so
// every device pulls it, and refuses what the owner couldn't do. Agent changes carry the device id
// agent:<token id>.
import type { SupabaseClient } from '@supabase/supabase-js';
import { mk } from '../../../src/core/editor/clipBlock';
import { descriptionBlocks, fenced } from './mermaidText';

export type PageType = 'single' | 'planning' | 'archive';
export type ProjectKind = 'personal' | 'project';
export type Role = 'admin' | 'member' | 'guest';

export const PAGE_TYPE_LABEL: Record<PageType, string> = { single: 'Blank', planning: 'Planning', archive: 'Archive' };

export interface Project { id: string; name: string; kind: ProjectKind; role: Role; pages: number }
export interface PageSummary { id: string; title: string; type: PageType; updatedAt: string }
export interface Page extends PageSummary { projectId: string; blocks: { id: string; type: string; text: string; checked: boolean; parent: string | null }[] }

export interface Op { id: string; entity: 'workspace' | 'note' | 'block'; entityId: string; type: string; version: number; base?: number; payload: Record<string, unknown> }
interface Outcome { id: string; status: string; reason?: string }

export class NotevraError extends Error {}
/** Someone changed the same thing at the same moment: read it again and retry. */
export class ConflictError extends NotevraError {}

export function fail(what: string, error: { message: string } | null): never {
  throw new NotevraError(`${what}: ${error?.message ?? 'unknown error'}`);
}

/** Save ops the way the app does. Throws with the database's reason when any is refused. */
export async function push(db: SupabaseClient, device: string, ops: Op[]): Promise<void> {
  const { data, error } = await db.rpc('sync_push', { device, ops });
  if (error) fail('Notevra refused the change', error);
  const bad = (data as Outcome[]).find((o) => o.status !== 'ack');
  if (bad?.status === 'conflict') throw new ConflictError('It was changed somewhere else at the same moment.');
  if (bad?.status === 'deleted') throw new NotevraError('Notevra refused the change: it is in the Trash.');
  if (bad) throw new NotevraError(`Notevra refused the change: ${bad.reason ?? bad.status}`);
}

/** Your Personal space and every project you're in, with your role and how many pages each has. */
export async function listProjects(db: SupabaseClient, userId: string): Promise<Project[]> {
  const mine = await db.from('workspace_members').select('workspace_id, role').eq('user_id', userId).eq('membership', 'active');
  if (mine.error) fail('Couldn’t read your projects', mine.error);
  const roleOf = new Map((mine.data as { workspace_id: string; role: Role }[]).map((m) => [m.workspace_id, m.role]));
  const ids = [...roleOf.keys()];
  if (!ids.length) return [];

  const [spaces, log, notes] = await Promise.all([
    db.from('workspaces').select('id, name, created_at').in('id', ids).order('created_at'),
    // the server table doesn't record personal vs project; the synced change log does (reconciler.ts)
    db.from('sync_ops').select('entity_id, payload, seq').eq('entity', 'workspace').in('entity_id', ids).order('seq', { ascending: false }),
    db.from('notes').select('workspace_id').in('workspace_id', ids).is('deleted_at', null).eq('archived', false),
  ]);
  if (spaces.error) fail('Couldn’t read your projects', spaces.error);

  const kindOf = new Map<string, string>();
  for (const op of (log.data ?? []) as { entity_id: string; payload: { kind?: string } }[]) {
    if (op.payload?.kind && !kindOf.has(op.entity_id)) kindOf.set(op.entity_id, op.payload.kind);
  }
  const count = new Map<string, number>();
  for (const n of (notes.data ?? []) as { workspace_id: string }[]) count.set(n.workspace_id, (count.get(n.workspace_id) ?? 0) + 1);

  return (spaces.data as { id: string; name: string }[]).map((w) => ({
    id: w.id,
    name: w.name,
    kind: kindOf.get(w.id) === 'shared' ? 'project' : 'personal',
    role: roleOf.get(w.id)!,
    pages: count.get(w.id) ?? 0,
  }));
}

/** The Personal space new pages go to when no project is named: the oldest one you own. */
export async function personalSpace(db: SupabaseClient, userId: string): Promise<Project | null> {
  return (await listProjects(db, userId)).find((p) => p.kind === 'personal' && p.role === 'admin') ?? null;
}

/** Live pages in a project, most recently changed first. Archived and deleted pages are left out. */
export async function listPages(db: SupabaseClient, projectId: string): Promise<PageSummary[]> {
  const { data, error } = await db
    .from('notes').select('id, title, type, updated_at')
    .eq('workspace_id', projectId).is('deleted_at', null).eq('archived', false)
    .order('updated_at', { ascending: false }).limit(200);
  if (error) fail('Couldn’t read the pages', error);
  return (data as { id: string; title: string; type: PageType; updated_at: string }[]).map((n) => ({
    id: n.id, title: n.title, type: n.type, updatedAt: n.updated_at,
  }));
}

/** A page with its blocks in order, or null when it doesn't exist or you can't see it. */
export async function getPage(db: SupabaseClient, pageId: string): Promise<Page | null> {
  const note = await db.from('notes').select('id, workspace_id, title, type, updated_at').eq('id', pageId).is('deleted_at', null).maybeSingle();
  if (note.error) fail('Couldn’t read the page', note.error);
  if (!note.data) return null;
  const blocks = await db.from('blocks').select('id, parent_block, type, text, checked, props').eq('note_id', pageId).is('deleted_at', null).order('position');
  if (blocks.error) fail('Couldn’t read the page', blocks.error);
  const n = note.data as { id: string; workspace_id: string; title: string; type: PageType; updated_at: string };
  return {
    id: n.id, projectId: n.workspace_id, title: n.title, type: n.type, updatedAt: n.updated_at,
    blocks: (blocks.data as { id: string; parent_block: string | null; type: string; text: string | null; checked: boolean; props: { code?: string; language?: string } | null }[]).map((b) => ({
      id: b.id, parent: b.parent_block, type: b.type, checked: b.checked,
      // code lives in props, so without this an agent can't read back a diagram it made
      text: b.type === 'code' && b.props?.code ? fenced(b.props) : b.text ?? '',
    })),
  };
}

/** A new project, with you as its admin. Returns its id. */
export async function createProject(db: SupabaseClient, device: string, name: string): Promise<string> {
  const id = crypto.randomUUID();
  // kind travels in the payload: it's what puts the project under PROJECTS on every device
  await push(db, device, [{ id: crypto.randomUUID(), entity: 'workspace', entityId: id, type: 'CreateWorkspace', version: 1, payload: { name, kind: 'shared' } }]);
  return id;
}

/** A new page, with the description (if any) in a Text area and its Mermaid diagrams drawn. Returns its id. */
export async function createPage(
  db: SupabaseClient,
  device: string,
  input: { projectId: string; title: string; type: PageType; description?: string },
): Promise<string> {
  const id = crypto.randomUUID();
  const ops: Op[] = [{
    id: crypto.randomUUID(), entity: 'note', entityId: id, type: 'CreateNote', version: 1,
    payload: { workspace_id: input.projectId, title: input.title, type: input.type, properties: {}, archived: false, favorite: false },
  }];
  const text = input.description?.trim();
  // on a list page every top-level block is an item, so its text stays whole
  const blocks = !text ? [] : input.type === 'archive' ? [mk('textarea', text)] : descriptionBlocks(text);
  blocks.forEach((b, i) => ops.push({
    id: crypto.randomUUID(), entity: 'block', entityId: crypto.randomUUID(), type: 'CreateBlock', version: 1,
    payload: { note_id: id, parent_block: null, position: i + 1, type: b.type, text: b.text, checked: false, props: b.props },
  }));
  await push(db, device, ops);
  return id;
}

/** A page as plain text an agent can read: tasks as checkboxes, nested lines indented. */
export function pageAsText(page: Page): string {
  const depth = new Map<string, number>();
  const lines = [`# ${page.title}`, `${PAGE_TYPE_LABEL[page.type]} page · id ${page.id}`, ''];
  for (const b of page.blocks) {
    const d = b.parent ? (depth.get(b.parent) ?? 0) + 1 : 0;
    depth.set(b.id, d);
    const pad = '  '.repeat(d);
    if (b.type === 'task') lines.push(`${pad}- [${b.checked ? 'x' : ' '}] ${b.text}  (task id ${b.id})`);
    else if (b.type === 'divider') lines.push(`${pad}---`);
    else if (b.text) lines.push(`${pad}${b.text}`);
  }
  return lines.join('\n').trimEnd();
}
