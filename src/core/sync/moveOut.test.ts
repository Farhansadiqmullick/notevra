import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/core/db/schema';
import { applyMoveOut } from './moveOut';
import type { Operation } from './types';

const op: Operation = {
  id: '1', entity: 'note', entityId: 'n1', type: 'MoveNoteOut', payload: { workspaceId: 'to' }, version: 3, createdAt: 9,
};

async function page(edit: { version: number; dirty: 0 | 1 }) {
  await db.notes.add({
    id: 'n1', workspaceId: 'from', title: 'Plan', type: 'single', archived: 0, favorite: 0, deletedAt: null,
    updatedAt: 1, syncedVersion: 3, ...edit,
  });
}

async function joined(id: string) {
  await db.workspaces.add({
    id, ownerId: 'x', name: id, kind: 'shared', role: 'member', membership: 'active',
    updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0,
  });
}

beforeEach(async () => {
  await Promise.all([db.notes.clear(), db.workspaces.clear()]);
});

describe('a page moved out of a shared project', () => {
  it('leaves the device of someone who is not in the new project', async () => {
    await page({ version: 3, dirty: 0 });
    const forget = vi.fn(async () => true);
    expect(await applyMoveOut(op, forget)).toBe(true);
    expect(forget).toHaveBeenCalledWith('n1');
  });

  it('follows someone who is in both, at the version the server gave it', async () => {
    await page({ version: 3, dirty: 0 });
    await joined('to');
    const forget = vi.fn(async () => true);
    await applyMoveOut(op, forget);
    expect(forget).not.toHaveBeenCalled();
    expect(await db.notes.get('n1')).toMatchObject({ workspaceId: 'to', version: 4, syncedVersion: 4, dirty: 0 });
  });

  it('keeps an unsent edit on top of the move', async () => {
    await page({ version: 5, dirty: 1 });
    await joined('to');
    await applyMoveOut(op, async () => true);
    expect(await db.notes.get('n1')).toMatchObject({ workspaceId: 'to', version: 6, syncedVersion: 4, dirty: 1 });
  });
});
