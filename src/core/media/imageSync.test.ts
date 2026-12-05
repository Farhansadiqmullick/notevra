import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/core/auth/supabase', () => ({
  isAuthConfigured: true,
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token-1' } } }) } },
}));

const { recordMock } = vi.hoisted(() => ({ recordMock: vi.fn() }));
vi.mock('@/core/sync/syncLog', () => ({ record: recordMock }));

import { db, type BlockRow, type NoteRow } from '@/core/db/schema';
import { sha256Hex } from '@/core/media/imageProcessing';
import { storage } from '@/core/media/storage';
import { downloadImage, imageApiBase, imageLink, LIVE_SITE, resultOf, uploadImage } from './remoteImages';
import { pendingUploads, queueImageRemoval, syncImagesOnce } from './imageSync';

const CS_A = 'a'.repeat(64);
const CS_B = 'b'.repeat(64);

function note(id: string, over: Partial<NoteRow> = {}): NoteRow {
  return {
    id, workspaceId: 'ws', title: id, type: 'single', archived: 0, favorite: 0, deletedAt: null,
    updatedAt: 1, version: 2, syncedVersion: 2, dirty: 0, ...over,
  };
}

function image(id: string, noteId: string, checksum: string, over: Partial<BlockRow> = {}): BlockRow {
  return {
    id, noteId, parentBlock: null, position: 1, type: 'image', props: { attachmentId: checksum },
    deletedAt: null, updatedAt: 1, version: 1, syncedVersion: 1, dirty: 0, ...over,
  };
}

const webp = (text: string) => new Blob([`RIFF0000WEBP${text}`], { type: 'image/webp' });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await Promise.all([
    db.notes.clear(), db.blocks.clear(), db.blobs.clear(), db.tombstones.clear(),
    db.remote_images.clear(), db.image_purges.clear(),
  ]);
  recordMock.mockClear();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  // .env.local may point at a local image function; these tests expect the default
  vi.stubEnv('VITE_IMAGE_API_URL', '');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('imageApiBase', () => {
  it('the website uses its own address', () => {
    expect(imageApiBase()).toBe('/api/images');
  });

  it('the desktop app always uses the live site, whatever VITE_SITE_URL says', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubEnv('VITE_SITE_URL', 'https://somewhere-else.example');
    expect(imageApiBase()).toBe(`${LIVE_SITE}/api/images`);
  });

  it('an override wins everywhere', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    vi.stubEnv('VITE_IMAGE_API_URL', 'http://localhost:8788/api/images/');
    expect(imageApiBase()).toBe('http://localhost:8788/api/images');
  });
});

describe('resultOf', () => {
  it('maps server answers to what the client does next', () => {
    expect(resultOf(201)).toBe('ok');
    expect(resultOf(204)).toBe('ok');
    expect(resultOf(404)).toBe('missing');
    expect(resultOf(403)).toBe('denied');
    expect(resultOf(422)).toBe('denied');
    expect(resultOf(401)).toBe('retry');
    expect(resultOf(409)).toBe('retry');
    expect(resultOf(500)).toBe('retry');
  });
});

describe('pendingUploads', () => {
  it('picks image blocks on live, synced pages that are not on the server yet', async () => {
    await db.notes.bulkPut([
      note('n1'),
      note('never-synced', { syncedVersion: 0 }),
      note('trashed', { deletedAt: 5 }),
    ]);
    await db.blocks.bulkPut([
      image('b1', 'n1', CS_A),
      image('b2', 'n1', CS_A), // same image twice on one page → one upload
      image('b3', 'n1', CS_B, { deletedAt: 3 }),
      image('b4', 'never-synced', CS_A),
      image('b5', 'trashed', CS_A),
      { ...image('b6', 'n1', CS_B), type: 'paragraph' },
    ]);
    await storage.put(webp('a'), { checksum: CS_A });
    expect(await pendingUploads()).toEqual([{ noteId: 'n1', checksum: CS_A }]);

    await db.remote_images.put({ noteId: 'n1', checksum: CS_A, at: 1 });
    expect(await pendingUploads()).toEqual([]);
  });

  it('leaves an image whose bytes are not on this device to the device that has them', async () => {
    await db.notes.put(note('n1'));
    await db.blocks.put(image('b1', 'n1', CS_A));
    expect(await pendingUploads()).toEqual([]);
  });
});

describe('uploadImage', () => {
  it('records the image as shared only when the server accepts it', async () => {
    await storage.put(webp('x'), { checksum: CS_A });

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await uploadImage('n1', CS_A)).toBe('retry');
    expect(await db.remote_images.count()).toBe(0);

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 201 }));
    expect(await uploadImage('n1', CS_A)).toBe('ok');
    expect(await db.remote_images.get(['n1', CS_A])).toBeTruthy();

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(`/api/images/n1/${CS_A}`);
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toBe('Bearer token-1');
  });

  it('a failed upload never deletes the local copy', async () => {
    await storage.put(webp('x'), { checksum: CS_A });
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    expect(await uploadImage('n1', CS_A)).toBe('retry');
    expect(await storage.get(CS_A)).toBeTruthy();
  });

  it('a missing local copy sends nothing', async () => {
    expect(await uploadImage('n1', CS_A)).toBe('missing');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the image as the type it really is, PNG from the Mac app included', async () => {
    await storage.put(new Blob(['png-bytes'], { type: 'image/png' }), { checksum: CS_A });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 201 }));
    expect(await uploadImage('n1', CS_A)).toBe('ok');
    expect(fetchMock.mock.calls[0][1].headers['Content-Type']).toBe('image/png');
  });

  it('quotes the server’s reason when it refuses', async () => {
    await storage.put(webp('x'), { checksum: CS_A });
    const problems: string[] = [];
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Image is over 5 MB.' }), { status: 413 }));
    expect(await uploadImage('n1', CS_A, problems)).toBe('denied');
    expect(problems).toEqual([`PUT /api/images/n1/${CS_A} → 413 Image is over 5 MB.`]);
  });
});

describe('imageLink', () => {
  it('asks the server for a signed link', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ url: 'https://x/api/images/n1/a?exp=1&sig=2', expiresAt: 5 }), { status: 201 }),
    );
    expect(await imageLink('n1', CS_A)).toEqual({ url: 'https://x/api/images/n1/a?exp=1&sig=2', expiresAt: 5 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/images/n1/${CS_A}`);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer token-1');
  });

  it('passes on why a link was refused', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ message: 'No access to this page.' }), { status: 403 }));
    expect(await imageLink('n1', CS_A)).toEqual({ error: 'No access to this page.' });
  });
});

describe('downloadImage', () => {
  it('stores bytes that match their checksum', async () => {
    const bytes = webp('real');
    const checksum = await sha256Hex(bytes);
    fetchMock.mockResolvedValueOnce(new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/webp' } }));
    expect(await downloadImage('n1', checksum)).toBe('ok');
    expect(await storage.get(checksum)).toBeTruthy();
    expect(await db.remote_images.get(['n1', checksum])).toBeTruthy();
  });

  it('never stores bytes that do not match their checksum', async () => {
    fetchMock.mockResolvedValueOnce(new Response(webp('other'), { status: 200 }));
    expect(await downloadImage('n1', CS_A)).toBe('missing');
    expect(await storage.get(CS_A)).toBeUndefined();
  });

  it('reports an image nobody has uploaded yet', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    expect(await downloadImage('n1', CS_A)).toBe('missing');
  });
});

describe('syncImagesOnce', () => {
  it('a page wipe waits until the page purge has reached the server', async () => {
    await queueImageRemoval('gone', null);
    await db.tombstones.put({ id: 'gone', entity: 'note', version: 3, syncedVersion: 0, dirty: 1, createdAt: 1 });
    await syncImagesOnce();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await db.image_purges.count()).toBe(1);

    await db.tombstones.clear();
    await db.remote_images.put({ noteId: 'gone', checksum: CS_A, at: 1 });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await syncImagesOnce();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/images/gone');
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
    expect(await db.image_purges.count()).toBe(0);
    expect(await db.remote_images.count()).toBe(0);
  });

  it('keeps a removal queued while the server says try again', async () => {
    await queueImageRemoval('n1', CS_A);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    await syncImagesOnce();
    expect(await db.image_purges.get(`n1/${CS_A}`)).toBeTruthy();
  });

  it('uploads pending images after removals', async () => {
    await db.notes.put(note('n1'));
    await db.blocks.put(image('b1', 'n1', CS_A));
    await storage.put(webp('x'), { checksum: CS_A });
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    await syncImagesOnce();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await pendingUploads()).toEqual([]);
  });

  it('writes each upload round to the sync log, with the address and the reason it failed', async () => {
    await db.notes.put(note('n1'));
    await db.blocks.bulkPut([image('b1', 'n1', CS_A), image('b2', 'n1', CS_B)]);
    await storage.put(webp('a'), { checksum: CS_A });
    await storage.put(webp('b'), { checksum: CS_B });
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockRejectedValueOnce(new TypeError('Load failed'));
    await syncImagesOnce();

    expect(recordMock).toHaveBeenCalledTimes(1);
    expect(recordMock.mock.calls[0][0]).toMatchObject({
      kind: 'image', target: '/api/images', sent: 2, acked: 1, rejected: 0, ok: false,
      error: `PUT /api/images/n1/${CS_B} failed to send: Load failed`,
    });
  });

  it('writes nothing to the sync log when there was nothing to upload', async () => {
    await syncImagesOnce();
    expect(recordMock).not.toHaveBeenCalled();
  });

  it('logs every distinct problem of a round, so one cannot hide another', async () => {
    await db.notes.put(note('n1'));
    await db.blocks.bulkPut([image('b1', 'n1', CS_A), image('b2', 'n1', CS_B)]);
    await storage.put(new Blob(['a'], { type: 'image/png' }), { checksum: CS_A });
    await storage.put(webp('b'), { checksum: CS_B });
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Only WebP images are stored.' }), { status: 415 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    await syncImagesOnce();

    expect(recordMock.mock.calls[0][0]).toMatchObject({
      sent: 2, acked: 0, rejected: 1, ok: false,
      error: `PUT /api/images/n1/${CS_A} → 415 Only WebP images are stored. · PUT /api/images/n1/${CS_B} → 500`,
    });
  });

  // last: it leaves the waiting count back at zero for whatever runs after
  it('counts images waiting for another device, and logs only when that count changes', async () => {
    // a page no earlier test touched: refusals are remembered for the session
    await db.notes.put(note('n-waiting'));
    await db.blocks.put(image('b1', 'n-waiting', CS_A));

    await syncImagesOnce();
    await syncImagesOnce();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordMock).toHaveBeenCalledTimes(1);
    expect(recordMock.mock.calls[0][0]).toMatchObject({ kind: 'image', sent: 0, waiting: 1, ok: true });

    await db.blocks.clear();
    await syncImagesOnce();
    expect(recordMock).toHaveBeenCalledTimes(2);
    expect(recordMock.mock.calls[1][0]).toMatchObject({ waiting: 0 });
  });
});
