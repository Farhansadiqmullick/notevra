import { describe, it, expect, beforeEach } from 'vitest';
import { db, type BlockRow } from '@/core/db/schema';
import { blockService } from './block.service';
import { reviveIfEdited } from './archivedRevive';

const archived = (over: Partial<BlockRow> = {}): BlockRow => ({
  id: 't', noteId: 'n', parentBlock: null, position: 0, type: 'task', text: 'Call the bank', checked: 0,
  props: { archived: 1, priority: 'high' }, deletedAt: null, updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0, ...over,
});

describe('reviveIfEdited', () => {
  it('brings an archived task back when its text, tick or other properties change', () => {
    expect(reviveIfEdited(archived(), { text: 'Call the bank today' }).props).toEqual({ priority: 'high' });
    expect(reviveIfEdited(archived(), { checked: 1 }).props).toEqual({ priority: 'high' });
    expect(reviveIfEdited(archived(), { props: { archived: 1, priority: 'low' } }).props).toEqual({ priority: 'low' });
  });

  it('keeps it archived when nothing really changed, or it was only moved', () => {
    const same = { props: { priority: 'high', archived: 1 } };
    expect(reviveIfEdited(archived(), same)).toBe(same);
    expect(reviveIfEdited(archived(), { text: 'Call the bank' }).props).toBeUndefined();
    expect(reviveIfEdited(archived(), { position: 3 }).props).toBeUndefined();
  });

  it('leaves tasks that are not archived as they are', () => {
    const patch = { text: 'x' };
    expect(reviveIfEdited(archived({ props: {} }), patch)).toBe(patch);
  });
});

describe('through blockService', () => {
  beforeEach(async () => {
    await Promise.all([db.blocks.clear(), db.sync_queue.clear()]);
  });

  it('typing into an archived task brings it back; archiving still sticks', async () => {
    const id = await blockService.createBlock('n', 'task', { text: 'Renew passport' });
    await blockService.archiveBlock(id);
    expect((await db.blocks.get(id))!.props?.archived).toBe(1);

    await blockService.updateBlock(id, { text: 'Renew passport before May' });
    expect((await db.blocks.get(id))!.props?.archived).toBeUndefined();
  });
});
