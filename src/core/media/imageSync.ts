import { db } from '@/core/db/schema';
import { logger } from '@/core/logging/logger';
import { record } from '@/core/sync/syncLog';
import { debounce } from '@/utils/debounce';
import { accessToken, imageApiBase, removeImage, uploadImage } from './remoteImages';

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

interface UploadScan {
  ready: ImageRef[];
  waiting: number; // not on the server and not on this device: the device that has them uploads them
}

// image blocks on live, already-synced pages whose bytes aren't on the server yet
async function scanUploads(): Promise<UploadScan> {
  const [blocks, uploaded, local] = await Promise.all([
    db.blocks.where('type').equals('image').toArray(),
    db.remote_images.toCollection().primaryKeys(),
    db.blobs.toCollection().primaryKeys(),
  ]);
  const done = new Set((uploaded as [string, string][]).map(([n, c]) => keyOf(n, c)));
  const here = new Set(local as string[]);
  const noteIds = [...new Set(blocks.map((b) => b.noteId))];
  const notes = new Map((await db.notes.bulkGet(noteIds)).filter((n) => !!n).map((n) => [n!.id, n!]));

  const ready = new Map<string, ImageRef>();
  const waiting = new Set<string>();
  for (const b of blocks) {
    const checksum = b.props?.attachmentId;
    if (typeof checksum !== 'string' || b.deletedAt) continue;
    const note = notes.get(b.noteId);
    if (!note || note.deletedAt || note.syncedVersion === 0) continue;
    const key = keyOf(b.noteId, checksum);
    if (done.has(key) || refused.has(key)) continue;
    if (here.has(checksum)) ready.set(key, { noteId: b.noteId, checksum });
    else waiting.add(key);
  }
  return { ready: [...ready.values()], waiting: waiting.size };
}

export async function pendingUploads(): Promise<ImageRef[]> {
  return (await scanUploads()).ready;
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

interface UploadRound {
  sent: number;
  acked: number;
  rejected: number;
  waiting: number;
  problems: string[];
}

async function runUploads(round: UploadRound): Promise<void> {
  const { ready, waiting } = await scanUploads();
  round.waiting = waiting;
  for (const { noteId, checksum } of ready) {
    round.sent++;
    const result = await uploadImage(noteId, checksum, round.problems);
    if (result === 'ok') round.acked++;
    if (result === 'denied') {
      round.rejected++;
      refused.add(keyOf(noteId, checksum));
    }
  }
}

let running = false;
// a round with nothing to send is logged only when this count changes, not every 20 seconds
let lastWaiting = 0;

export async function syncImagesOnce(): Promise<void> {
  if (running || !(await accessToken())) return;
  running = true;
  const startedAt = Date.now();
  const round: UploadRound = { sent: 0, acked: 0, rejected: 0, waiting: 0, problems: [] };
  try {
    await runRemovals();
    await runUploads(round);
  } catch (e) {
    log.warn('image sync round failed; will retry', e);
    round.problems.push(e instanceof Error ? e.message : String(e));
  } finally {
    running = false;
    if (round.sent || round.problems.length || round.waiting !== lastWaiting) {
      lastWaiting = round.waiting;
      const problems = [...new Set(round.problems)];
      record({
        kind: 'image',
        target: imageApiBase(),
        sent: round.sent,
        acked: round.acked,
        rejected: round.rejected,
        waiting: round.waiting,
        ok: problems.length === 0,
        // every distinct problem, so one can never hide another
        error: problems.length ? problems.join(' · ') : undefined,
        ms: Date.now() - startedAt,
      });
    }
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
