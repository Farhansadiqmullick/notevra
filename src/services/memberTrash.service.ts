// A member's two ways back to a page an admin deleted: ask an admin to restore it, or keep a private copy.
import { db } from '@/core/db/schema';
import { supabase, isAuthConfigured } from '@/core/auth/supabase';
import { canonicalPersonal } from '@/core/db/personal';
import type { ClipBlock } from '@/core/editor/clipboard';
import { storage } from '@/core/media/storage';
import { downloadImage } from '@/core/media/remoteImages';
import { DbError } from '@/core/errors';
import { logger } from '@/core/logging/logger';
import { noteService } from './note.service';
import { blockService } from './block.service';

const log = logger.scoped('memberTrash');

export type RestoreAsk = 'sent' | 'already_asked' | 'not_deleted' | 'is_admin' | 'not_found' | 'offline';

export async function requestRestore(noteId: string): Promise<RestoreAsk> {
  if (!isAuthConfigured || !supabase) return 'offline';
  const { data, error } = await supabase.rpc('request_restore', { n: noteId });
  if (error) {
    log.warn('restore request failed', { noteId, detail: error.message });
    return 'offline';
  }
  return data as RestoreAsk;
}

function imagesIn(blocks: ClipBlock[], into = new Set<string>()): Set<string> {
  for (const b of blocks) {
    const cs = b.props?.attachmentId;
    if (typeof cs === 'string') into.add(cs);
    if (b.children) imagesIn(b.children, into);
  }
  return into;
}

// fetched from the original while it still exists; the copy's own upload then runs as for any page
async function fetchMissingImages(noteId: string, blocks: ClipBlock[]): Promise<number> {
  let missing = 0;
  for (const cs of imagesIn(blocks)) {
    if (await storage.get(cs)) continue;
    if ((await downloadImage(noteId, cs)) !== 'ok') missing++;
  }
  return missing;
}

/** Copy a page into my Personal space as a read-only private copy. */
export async function keepPrivateCopy(noteId: string): Promise<{ id: string; missingImages: number }> {
  const note = await db.notes.get(noteId);
  if (!note) throw new DbError(`note ${noteId} not found`, 'note/not-found');
  const home = canonicalPersonal(await db.workspaces.toArray());
  if (!home) throw new DbError('no personal space on this device', 'workspace/not-found');

  const tops = (await db.blocks.where('noteId').equals(noteId).toArray())
    .filter((b) => !b.parentBlock && !b.deletedAt)
    .sort((a, b) => a.position - b.position);
  const envelope = await blockService.copyBlocks(tops.map((b) => b.id));
  const missingImages = await fetchMissingImages(noteId, envelope.blocks);

  const { awaitingTitle: _a, smartList: _s, ...kept } = note.properties ?? {};
  const id = await noteService.createNote({
    workspaceId: home.id,
    type: note.type,
    title: note.title,
    properties: { ...kept, privateCopy: { from: noteId, at: Date.now() } },
  });
  await blockService.pasteBlocks(id, envelope);
  log.debug('keepPrivateCopy', { from: noteId, id, blocks: tops.length, missingImages });
  return { id, missingImages };
}
