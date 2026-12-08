// Comments sync on their own: one author each and nothing to merge, so "send mine, fetch the page's new ones" is enough.
import { db, type CommentRow } from '@/core/db/schema';
import { isAuthConfigured, supabase } from '@/core/auth/supabase';
import { logger } from '@/core/logging/logger';

const log = logger.scoped('comments');
const TABLE = 'comments';
// rows that commit out of order can land just behind the cursor; re-reading a few seconds is cheap and idempotent
const OVERLAP_MS = 5_000;
const PAGE = 500;

export interface ServerComment {
  id: string;
  note_id: string;
  block_id: string;
  author_id: string;
  author_name: string;
  author_role: string;
  body: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export function fromServer(r: ServerComment): CommentRow {
  return {
    id: r.id,
    noteId: r.note_id,
    blockId: r.block_id,
    authorId: r.author_id,
    authorName: r.author_name,
    authorRole: r.author_role,
    body: r.body,
    createdAt: Date.parse(r.created_at),
    updatedAt: Date.parse(r.updated_at),
    deletedAt: r.deleted_at ? Date.parse(r.deleted_at) : null,
    pending: 0,
  };
}

export const cursorKey = (userId: string, noteId: string) => `comments.cursor:${userId}:${noteId}`;

/** The server's rows win, except over a change of mine that hasn't been sent yet. */
export async function applyPulled(rows: ServerComment[]): Promise<void> {
  await db.transaction('rw', db.comments, async () => {
    const local = await db.comments.bulkGet(rows.map((r) => r.id));
    await db.comments.bulkPut(rows.filter((_, i) => local[i]?.pending !== 1).map(fromServer));
  });
}

/** Fetch what changed on one page since this account last looked. */
export async function pullNote(userId: string, noteId: string): Promise<boolean> {
  if (!isAuthConfigured || !supabase) return false;
  const key = cursorKey(userId, noteId);
  const since = Number((await db.meta.get(key))?.value ?? 0);
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .eq('note_id', noteId)
    .gt('updated_at', new Date(Math.max(0, since - OVERLAP_MS)).toISOString())
    .order('updated_at')
    .limit(PAGE);
  if (error) {
    log.warn('pull failed', { detail: error.message });
    return false;
  }
  const rows = (data ?? []) as ServerComment[];
  if (!rows.length) return true;
  await applyPulled(rows);
  await db.meta.put({ key, value: Date.parse(rows[rows.length - 1]!.updated_at) });
  return true;
}

const toServer = (c: CommentRow) => ({
  id: c.id,
  note_id: c.noteId,
  block_id: c.blockId,
  body: c.body,
  deleted_at: c.deletedAt ? new Date(c.deletedAt).toISOString() : null,
});

// a refusal on a page the server hasn't got yet is "not yet", not "no"
async function refusedForGood(noteId: string): Promise<boolean> {
  return ((await db.notes.get(noteId))?.syncedVersion ?? 0) > 0;
}

async function sendOne(c: CommentRow): Promise<void> {
  const { data, error } = await supabase!.from(TABLE).upsert(toServer(c), { onConflict: 'id' }).select().single();
  if (error) {
    log.warn('send failed', { id: c.id, detail: error.message });
    if (error.code === '42501' && (await refusedForGood(c.noteId))) await db.comments.update(c.id, { pending: 2 });
    return;
  }
  await db.transaction('rw', db.comments, async () => {
    const now = await db.comments.get(c.id);
    const changedMeanwhile = now && (now.body !== c.body || now.deletedAt !== c.deletedAt);
    if (!changedMeanwhile) return void (await db.comments.put(fromServer(data as ServerComment)));
    const s = fromServer(data as ServerComment);
    await db.comments.update(c.id, { authorName: s.authorName, authorRole: s.authorRole, createdAt: s.createdAt });
  });
}

// mine, plus an admin's delete of someone else's; another account's leftovers on this device stay put
async function sendable(userId: string): Promise<CommentRow[]> {
  return db.comments
    .where('pending')
    .equals(1)
    .filter((c) => c.authorId === userId || c.deletedAt !== null)
    .toArray();
}

let tail: Promise<void> = Promise.resolve();

/** Send every waiting comment, one round at a time. */
export function pushPending(userId: string): Promise<void> {
  if (!isAuthConfigured || !supabase) return Promise.resolve();
  tail = tail
    .then(async () => {
      for (const c of await sendable(userId)) await sendOne(c);
    })
    .catch((e) => log.warn('push round failed', e));
  return tail;
}
