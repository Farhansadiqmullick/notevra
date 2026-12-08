// Comments are written to the device first and sent by core/sync/commentSync.ts.
import { db, newId, type CommentRow } from '@/core/db/schema';

export const COMMENT_MAX = 4000;
// the page's general thread, stored in block_id; block ids are uuids, so it can't collide
export const PAGE_THREAD = 'page';

export interface CommentAuthor {
  id: string;
  name: string;
  role: string;
}

const clean = (body: string) => body.trim().slice(0, COMMENT_MAX);

export const commentService = {
  async add(noteId: string, blockId: string, body: string, author: CommentAuthor): Promise<string | null> {
    const text = clean(body);
    if (!text) return null;
    const row: CommentRow = {
      id: newId(),
      noteId,
      blockId,
      authorId: author.id,
      authorName: author.name || 'You',
      authorRole: author.role,
      body: text,
      createdAt: Date.now(),
      updatedAt: 0,
      deletedAt: null,
      pending: 1,
    };
    await db.comments.add(row);
    return row.id;
  },

  async edit(id: string, body: string): Promise<boolean> {
    const text = clean(body);
    if (!text) return false;
    return (await db.comments.update(id, { body: text, pending: 1 })) > 0;
  },

  async remove(id: string): Promise<void> {
    const row = await db.comments.get(id);
    if (!row) return;
    // never sent: nobody else has it, so it can just go
    if (row.pending === 1 && row.updatedAt === 0) return void (await db.comments.delete(id));
    await db.comments.update(id, { deletedAt: Date.now(), pending: 1 });
  },

  /** Live comments on one page, grouped by block, oldest first. */
  async byBlock(noteId: string): Promise<Map<string, CommentRow[]>> {
    const rows = (await db.comments.where('noteId').equals(noteId).toArray())
      .filter((c) => c.deletedAt === null)
      .sort((a, b) => a.createdAt - b.createdAt);
    const map = new Map<string, CommentRow[]>();
    for (const c of rows) {
      const list = map.get(c.blockId);
      if (list) list.push(c);
      else map.set(c.blockId, [c]);
    }
    return map;
  },
};
