import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/core/db/schema';
import { applyPulled, fromServer, type ServerComment } from '@/core/sync/commentSync';
import { commentService, COMMENT_MAX, PAGE_THREAD } from './comment.service';

const NOTE = 'note-comments';
const GUS = { id: 'u-gus', name: 'Gus Guest', role: 'guest' };

beforeEach(async () => {
  await db.comments.clear();
});

const server = (id: string, body: string, extra: Partial<ServerComment> = {}): ServerComment => ({
  id, note_id: NOTE, block_id: 'b1', author_id: 'u-ada', author_name: 'Ada Admin', author_role: 'admin', body,
  created_at: '2026-12-08T10:00:00Z', updated_at: '2026-12-08T10:05:00Z', deleted_at: null, ...extra,
});

describe('commentService', () => {
  it('adds a trimmed comment, waiting to send', async () => {
    const id = await commentService.add(NOTE, 'b1', '  Is this .com?  ', GUS);
    const row = await db.comments.get(id!);
    expect([row?.body, row?.authorName, row?.authorRole, row?.pending]).toEqual(['Is this .com?', 'Gus Guest', 'guest', 1]);
  });

  it('refuses an empty comment and caps a long one', async () => {
    expect(await commentService.add(NOTE, 'b1', '   ', GUS)).toBeNull();
    const id = await commentService.add(NOTE, 'b1', 'x'.repeat(COMMENT_MAX + 50), GUS);
    expect((await db.comments.get(id!))?.body.length).toBe(COMMENT_MAX);
  });

  it('marks an edit as waiting to send', async () => {
    await applyPulled([server('c1', 'Old')]);
    expect(await commentService.edit('c1', 'New')).toBe(true);
    expect(await db.comments.get('c1')).toMatchObject({ body: 'New', pending: 1 });
  });

  it('drops a never-sent comment outright, but soft-deletes a sent one', async () => {
    const id = await commentService.add(NOTE, 'b1', 'oops', GUS);
    await commentService.remove(id!);
    expect(await db.comments.get(id!)).toBeUndefined();

    await applyPulled([server('c1', 'Sent')]);
    await commentService.remove('c1');
    const row = await db.comments.get('c1');
    expect([row?.deletedAt !== null, row?.pending]).toEqual([true, 1]);
  });

  it('groups live comments by block, oldest first', async () => {
    await applyPulled([
      server('c2', 'second', { created_at: '2026-12-08T10:02:00Z' }),
      server('c1', 'first', { created_at: '2026-12-08T10:01:00Z' }),
      server('c3', 'other block', { block_id: 'b2' }),
      server('c4', 'gone', { deleted_at: '2026-12-08T10:09:00Z' }),
    ]);
    const map = await commentService.byBlock(NOTE);
    expect(map.get('b1')?.map((c) => c.body)).toEqual(['first', 'second']);
    expect(map.get('b2')?.length).toBe(1);
  });
});

describe('the page thread', () => {
  it('keeps general comments apart from every line', async () => {
    await commentService.add(NOTE, PAGE_THREAD, 'About the whole page', GUS);
    await commentService.add(NOTE, 'b1', 'About one line', GUS);
    const map = await commentService.byBlock(NOTE);
    expect(map.get(PAGE_THREAD)?.map((c) => c.body)).toEqual(['About the whole page']);
    expect(map.get('b1')?.map((c) => c.body)).toEqual(['About one line']);
  });
});

describe('applyPulled', () => {
  it('takes the server row, with server times', async () => {
    await applyPulled([server('c1', 'Hello')]);
    expect(await db.comments.get('c1')).toEqual(fromServer(server('c1', 'Hello')));
  });

  it('never overwrites my edit that has not been sent yet', async () => {
    await applyPulled([server('c1', 'Old')]);
    await commentService.edit('c1', 'Mine, unsent');
    await applyPulled([server('c1', 'Old')]);
    expect((await db.comments.get('c1'))?.body).toBe('Mine, unsent');
  });

  it('lets an admin delete land over a comment that was already sent', async () => {
    await applyPulled([server('c1', 'Hi')]);
    await applyPulled([server('c1', 'Hi', { deleted_at: '2026-12-08T10:09:00Z' })]);
    expect((await commentService.byBlock(NOTE)).size).toBe(0);
  });
});
