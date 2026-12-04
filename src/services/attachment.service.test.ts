import { describe, it, expect, beforeEach } from 'vitest';
import { db, type BlockRow, type NoteRow } from '@/core/db/schema';
import { storage } from '@/core/media/storage';
import { attachmentService } from './attachment.service';
import { noteService } from './note.service';

const CS_A = 'a'.repeat(64);
const CS_B = 'b'.repeat(64);
const CS_AVATAR = 'c'.repeat(64);

function note(id: string, over: Partial<NoteRow> = {}): NoteRow {
  return {
    id, workspaceId: 'ws', title: id, type: 'single', archived: 0, favorite: 0, deletedAt: 9,
    updatedAt: 1, version: 2, syncedVersion: 2, dirty: 0, ...over,
  };
}

function image(id: string, noteId: string, checksum?: string, over: Partial<BlockRow> = {}): BlockRow {
  return {
    id, noteId, parentBlock: null, position: 1, type: 'image', props: checksum ? { attachmentId: checksum } : {},
    deletedAt: null, updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0, ...over,
  };
}

const blob = () => new Blob(['RIFF0000WEBP'], { type: 'image/webp' });

beforeEach(async () => {
  await Promise.all([
    db.notes.clear(), db.blocks.clear(), db.blobs.clear(), db.tombstones.clear(), db.attachments.clear(),
    db.profiles.clear(), db.image_purges.clear(), db.remote_images.clear(),
  ]);
  for (const cs of [CS_A, CS_B, CS_AVATAR]) await storage.put(blob(), { checksum: cs });
});

describe('delete forever cleans up images', () => {
  it('queues the server wipe and drops local bytes nothing else uses', async () => {
    await db.notes.bulkPut([note('gone'), note('other', { deletedAt: null })]);
    await db.blocks.bulkPut([
      image('g1', 'gone', CS_A),
      image('g2', 'gone', CS_B),
      image('o1', 'other', CS_B), // still shown on another page
    ]);
    await db.attachments.put({ id: 'at1', noteId: 'gone', blockId: 'g1', checksum: CS_A });

    await noteService.purgeNote('gone');

    expect(await db.image_purges.get('gone')).toMatchObject({ noteId: 'gone', checksum: null });
    expect(await storage.get(CS_A)).toBeUndefined();
    expect(await storage.get(CS_B)).toBeTruthy();
    expect(await db.attachments.count()).toBe(0);
  });

  it('a page the server never had queues nothing there', async () => {
    await db.notes.put(note('local', { syncedVersion: 0 }));
    await db.blocks.put(image('l1', 'local', CS_A));
    await noteService.purgeNote('local');
    expect(await db.image_purges.count()).toBe(0);
    expect(await storage.get(CS_A)).toBeUndefined();
  });

  it('never deletes a profile picture', async () => {
    await db.notes.put(note('gone'));
    await db.blocks.put(image('g1', 'gone', CS_AVATAR));
    await db.profiles.put({ id: 'p1', displayName: 'x', avatarChecksum: CS_AVATAR, updatedAt: 1 } as never);
    await noteService.purgeNote('gone');
    expect(await storage.get(CS_AVATAR)).toBeTruthy();
  });
});

describe('detach', () => {
  it('removes the image from the server and the device when nothing else uses it', async () => {
    await db.notes.put(note('n1', { deletedAt: null }));
    await db.blocks.put(image('b1', 'n1')); // props already cleared, as BlockImage does before detach
    await attachmentService.detach('b1', CS_A);
    expect(await db.image_purges.get(`n1/${CS_A}`)).toBeTruthy();
    expect(await storage.get(CS_A)).toBeUndefined();
  });

  it('keeps it while another block on the page still shows it, even a deleted one', async () => {
    await db.notes.put(note('n1', { deletedAt: null }));
    await db.blocks.bulkPut([image('b1', 'n1'), image('b2', 'n1', CS_A, { deletedAt: 4 })]);
    await attachmentService.detach('b1', CS_A);
    expect(await db.image_purges.count()).toBe(0);
    expect(await storage.get(CS_A)).toBeTruthy();
  });

  it('keeps the local bytes when another page uses them, but frees this page on the server', async () => {
    await db.notes.bulkPut([note('n1', { deletedAt: null }), note('n2', { deletedAt: null })]);
    await db.blocks.bulkPut([image('b1', 'n1'), image('b2', 'n2', CS_A)]);
    await attachmentService.detach('b1', CS_A);
    expect(await db.image_purges.get(`n1/${CS_A}`)).toBeTruthy();
    expect(await storage.get(CS_A)).toBeTruthy();
  });
});
