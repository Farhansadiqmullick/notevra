import { db } from '@/core/db/schema';
import { logger } from '@/core/logging/logger';
import { debounce } from '@/utils/debounce';
import { accessToken, removeImage, uploadImage } from './remoteImages';

const log = logger.scoped('image-sync');

export interface ImageRef {
  noteId: string;
  checksum: string;
}

// uploads the server refused this session; retried after a reload, not every round
const refused = new Set<string>();

const keyOf = (noteId: string, checksum: string | null) => (checksum ? `${noteId}/${checksum}` : noteId);

export async function queueImageRemoval(noteId: string, checksum: string | null): Promise<void> {
  await db.image_purges.put({ key: keyOf(noteId, checksum), noteId, checksum, at: Date.now() });
}

// image blocks on live, already-synced pages whose bytes aren't on the server yet
export async function pendingUploads(): Promise<ImageRef[]> {
  const [blocks, uploaded] = await Promise.all([
    db.blocks.where('type').equals('image').toArray(),
    db.remote_images.toCollection().primaryKeys(),
  ]);
  const done = new Set((uploaded as [string, string][]).map(([n, c]) => keyOf(n, c)));
  const noteIds = [...new Set(blocks.map((b) => b.noteId))];
  const notes = new Map((await db.notes.bulkGet(noteIds)).filter((n) => !!n).map((n) => [n!.id, n!]));

  const out = new Map<string, ImageRef>();
  for (const b of blocks) {
    const checksum = b.props?.attachmentId;
    if (typeof checksum !== 'string' || b.deletedAt) continue;
    const note = notes.get(b.noteId);
    if (!note || note.deletedAt || note.syncedVersion === 0) continue;
    const key = keyOf(b.noteId, checksum);
    if (!done.has(key) && !refused.has(key)) out.set(key, { noteId: b.noteId, checksum });
  }
  return [...out.values()];
}

async function runRemovals(): Promise<void> {
  for (const row of await db.image_purges.toArray()) {
    // a page wipe waits until the page's own purge has reached the server
    if (!row.checksum && (await db.tombstones.get(row.noteId))) continue;
    const result = await removeImage(row.noteId, row.checksum);
    if (result === 'retry') continue;
    if (result === 'denied') log.warn('image removal refused; dropping it', { key: row.key });
    await db.image_purges.delete(row.key);
    if (row.checksum) await db.remote_images.delete([row.noteId, row.checksum]);
    else await db.remote_images.where('noteId').equals(row.noteId).delete();
  }
}

async function runUploads(): Promise<void> {
  for (const { noteId, checksum } of await pendingUploads()) {
    const result = await uploadImage(noteId, checksum);
    if (result === 'denied') refused.add(keyOf(noteId, checksum));
  }
}

let running = false;

export async function syncImagesOnce(): Promise<void> {
  if (running || !(await accessToken())) return;
  running = true;
  try {
    await runRemovals();
    await runUploads();
  } catch (e) {
    log.warn('image sync round failed; will retry', e);
  } finally {
    running = false;
  }
}

// runs after each sync round settles; takes the engine as an argument to avoid an import cycle
export function startImageSync(engine: { state: string; onChange(fn: () => void): () => void }): () => void {
  const schedule = debounce(() => void syncImagesOnce(), 1500);
  const stop = engine.onChange(() => {
    if (engine.state === 'idle') schedule();
  });
  schedule();
  return stop;
}
