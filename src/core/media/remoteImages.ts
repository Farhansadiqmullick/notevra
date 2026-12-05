import { isAuthConfigured, supabase } from '@/core/auth/supabase';
import { isDesktopApp } from '@/core/auth/desktopAuthLink';
import { db } from '@/core/db/schema';
import { sha256Hex } from '@/core/media/imageProcessing';
import { storage } from '@/core/media/storage';
import { logger } from '@/core/logging/logger';

const log = logger.scoped('remote-images');

// ok: done · missing: nothing there · denied: no permission · retry: try again next round
export type RemoteResult = 'ok' | 'missing' | 'denied' | 'retry';

// must match connect-src in src-tauri/tauri.conf.json, or the desktop app blocks the request
export const LIVE_SITE = 'https://blocnote.farhanmullick.trade';

export function imageApiBase(): string {
  const override = import.meta.env.VITE_IMAGE_API_URL?.trim().replace(/\/+$/, '');
  if (override) return override;
  // the desktop app isn't served from the site, so it needs the full address
  return isDesktopApp() ? `${LIVE_SITE}/api/images` : '/api/images';
}

export async function accessToken(): Promise<string | null> {
  if (!isAuthConfigured || !supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export function resultOf(status: number): RemoteResult {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 404) return 'missing';
  if (status === 403 || status === 413 || status === 415 || status === 422) return 'denied'; // won't change on a retry
  return 'retry'; // includes 401 (token expired) and 409 (page not deleted on the server yet)
}

// problems collects a readable reason for each request that didn't succeed
async function call(method: string, path: string, body?: Blob, problems?: string[]): Promise<Response | null> {
  const token = await accessToken();
  if (!token) return null;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'image/webp';
  const url = `${imageApiBase()}/${path}`;
  try {
    const res = await fetch(url, { method, headers, body });
    if (!res.ok) problems?.push(`${method} ${url} → ${res.status}`);
    return res;
  } catch (e) {
    log.warn(`${method} ${path} failed to send`, e);
    problems?.push(`${method} ${url} failed to send: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

export async function uploadImage(noteId: string, checksum: string, problems?: string[]): Promise<RemoteResult> {
  const row = await storage.get(checksum);
  if (!row) {
    problems?.push(`no local copy of ${noteId}/${checksum}`);
    return 'missing';
  }
  const res = await call('PUT', `${noteId}/${checksum}`, row.blob, problems);
  if (!res) return 'retry';
  const result = resultOf(res.status);
  if (result === 'ok') await db.remote_images.put({ noteId, checksum, at: Date.now() });
  else log.warn('upload not accepted', { noteId, checksum, status: res.status });
  return result;
}

const inFlight = new Map<string, Promise<RemoteResult>>();

// one request per image, however many blocks show it at once
export function downloadImage(noteId: string, checksum: string): Promise<RemoteResult> {
  const key = `${noteId}/${checksum}`;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = fetchAndStore(noteId, checksum).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return pending;
}

async function fetchAndStore(noteId: string, checksum: string): Promise<RemoteResult> {
  const res = await call('GET', `${noteId}/${checksum}`);
  if (!res) return 'retry';
  const result = resultOf(res.status);
  if (result !== 'ok') return result;

  const blob = await res.blob();
  // the blob store is keyed by hash, so bytes that don't match must never be stored under it
  if ((await sha256Hex(blob)) !== checksum) {
    log.warn('downloaded image does not match its checksum; not stored', { noteId, checksum });
    return 'missing';
  }
  await storage.put(blob.type ? blob : new Blob([blob], { type: 'image/webp' }), { checksum });
  await db.remote_images.put({ noteId, checksum, at: Date.now() });
  return 'ok';
}

export async function removeImage(noteId: string, checksum: string | null): Promise<RemoteResult> {
  const res = await call('DELETE', checksum ? `${noteId}/${checksum}` : noteId);
  if (!res) return 'retry';
  return resultOf(res.status);
}
