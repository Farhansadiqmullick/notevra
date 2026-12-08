import { describe, it, expect, beforeEach, vi } from 'vitest';
import { db } from '@/core/db/schema';
import { isPrivateCopy } from '@/composables/useReadOnly';
import { keepPrivateCopy } from './memberTrash.service';
import { noteService } from './note.service';
import { blockService } from './block.service';

const downloadImage = vi.hoisted(() => vi.fn(async () => 'ok' as const));
vi.mock('@/core/media/remoteImages', () => ({ downloadImage }));

const PERSONAL = 'personal-ws';

async function sharedPage() {
  await db.workspaces.add({
    id: 'shared-ws', ownerId: 'someone', name: 'Team', kind: 'shared', role: 'member', membership: 'active',
    updatedAt: 2, version: 1, syncedVersion: 1, dirty: 0,
  });
  const id = await noteService.createNote({ workspaceId: 'shared-ws', type: 'planning', title: 'Plan', properties: { tags: ['q1'] } });
  const task = await blockService.createBlock(id, 'task', { text: 'Ship it' });
  await blockService.createBlock(id, 'paragraph', { text: 'a note under it', parentBlock: task });
  await blockService.createBlock(id, 'image', { props: { attachmentId: 'abc123' } });
  const gone = await blockService.createBlock(id, 'paragraph', { text: 'deleted line' });
  await blockService.deleteBlock(gone);
  await noteService.deleteNote(id);
  return { id, task };
}

beforeEach(async () => {
  await Promise.all([db.workspaces.clear(), db.notes.clear(), db.blocks.clear(), db.blobs.clear()]);
  downloadImage.mockClear();
  await db.workspaces.add({
    id: PERSONAL, ownerId: 'me', name: 'Personal', kind: 'personal', role: 'admin', membership: 'active',
    updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0,
  });
});

describe('keep a private copy of a page an admin deleted', () => {
  it('copies the page into Personal, marked private, with new ids and the same blocks', async () => {
    const { id, task } = await sharedPage();
    const { id: copyId } = await keepPrivateCopy(id);

    const copy = await db.notes.get(copyId);
    expect(copy?.workspaceId).toBe(PERSONAL);
    expect(copy?.title).toBe('Plan');
    expect(copy?.type).toBe('planning');
    expect(copy?.deletedAt).toBeNull();
    expect(isPrivateCopy(copy)).toBe(true);
    expect(copy?.properties?.tags).toEqual(['q1']);
    expect((copy?.properties?.privateCopy as { from: string }).from).toBe(id);

    const blocks = await db.blocks.where('noteId').equals(copyId).toArray();
    expect(blocks.map((b) => b.text ?? '').sort()).toEqual(['', 'Ship it', 'a note under it']);
    expect(blocks.some((b) => b.id === task)).toBe(false);
    const top = blocks.find((b) => b.text === 'Ship it')!;
    expect(blocks.find((b) => b.text === 'a note under it')?.parentBlock).toBe(top.id);
    expect(blocks.every((b) => b.dirty === 1 && b.syncedVersion === 0)).toBe(true);
  });

  it('leaves the original where it was, still in the Trash', async () => {
    const { id } = await sharedPage();
    await keepPrivateCopy(id);
    const original = await db.notes.get(id);
    expect(original?.workspaceId).toBe('shared-ws');
    expect(original?.deletedAt).toBeTruthy();
  });

  it('fetches an image that is not on this device from the original page', async () => {
    const { id } = await sharedPage();
    const { missingImages } = await keepPrivateCopy(id);
    expect(downloadImage).toHaveBeenCalledWith(id, 'abc123');
    expect(missingImages).toBe(0);
  });

  it('counts an image it could not fetch, and still makes the copy', async () => {
    downloadImage.mockResolvedValueOnce('missing' as never);
    const { id } = await sharedPage();
    const { id: copyId, missingImages } = await keepPrivateCopy(id);
    expect(missingImages).toBe(1);
    expect(await db.notes.get(copyId)).toBeTruthy();
  });

  it('is not a private copy when the mark is absent', () => {
    expect(isPrivateCopy({ properties: {} })).toBe(false);
    expect(isPrivateCopy(null)).toBe(false);
  });
});
