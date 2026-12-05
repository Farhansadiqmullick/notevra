// Shared note images in R2, permissions from Supabase — design/image-formats-and-links.md
import { checkLink, sha256Hex, signLink, sniffImageType } from '../../lib/imageGate';

interface R2ObjectBody {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
}
interface R2Objects {
  objects: { key: string }[];
  truncated: boolean;
  cursor?: string;
}
interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
  head(key: string): Promise<unknown | null>;
  put(key: string, value: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<R2Objects>;
}

interface Env {
  IMAGES: R2Bucket;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string; // the Pages secret production already has
  ALLOWED_ORIGINS?: string;
  IMAGE_LINK_SECRET?: string; // Pages secret; without it no links are made or honoured
}

interface Context {
  request: Request;
  env: Env;
  params: { path?: string | string[] };
}

const NOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHECKSUM = /^[a-f0-9]{64}$/;
const MAX_BYTES = 5 * 1024 * 1024;

type Access = 'yes' | 'no' | 'bad-token';
type Via = 'token' | 'link' | 'none';

export async function onRequest(context: Context): Promise<Response> {
  const started = Date.now();
  const via: { by: Via } = { by: 'none' };
  let res: Response;
  try {
    res = await handle(context, via);
  } catch (e) {
    console.error('image api failed', e instanceof Error ? e.message : String(e));
    res = reply(500, 'Image service error.', corsHeaders(context.request, context.env));
  }
  await logRequest(context.request, res, via.by, Date.now() - started);
  return res;
}

async function handle({ request, env, params }: Context, via: { by: Via }): Promise<Response> {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const [noteId, checksum] = parts;
  if (parts.length < 1 || parts.length > 2 || !NOTE_ID.test(noteId)) return reply(400, 'Bad image path.', cors);
  if (checksum !== undefined && !CHECKSUM.test(checksum)) return reply(400, 'Bad image checksum.', cors);

  const key = `${noteId}/${checksum}`;
  const url = new URL(request.url);

  // a signed link needs no sign-in: the signature is the gate
  if (request.method === 'GET' && checksum && url.searchParams.has('sig')) {
    via.by = 'link';
    return serveLink(env, noteId, checksum, url, cors);
  }

  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return reply(401, 'Sign in to use images.', cors);
  via.by = 'token';

  if (request.method === 'GET' && checksum) {
    const denied = await check(env, token, 'owns_note', noteId, cors);
    if (denied) return denied;
    return serve(env, key, cors, 'private, max-age=31536000, immutable');
  }

  if (request.method === 'POST' && checksum) {
    if (!env.IMAGE_LINK_SECRET) return reply(503, 'Image links are not set up.', cors);
    const denied = await check(env, token, 'owns_note', noteId, cors);
    if (denied) return denied;
    if (!(await env.IMAGES.head(key))) return reply(404, 'Image not uploaded yet.', cors);
    const { exp, sig } = await signLink(env.IMAGE_LINK_SECRET, noteId, checksum);
    const link = `${url.origin}${url.pathname}?exp=${exp}&sig=${sig}`;
    return json(201, { url: link, expiresAt: Number(exp) * 1000 }, cors);
  }

  if (request.method === 'PUT' && checksum) {
    const denied = await check(env, token, 'can_write_note', noteId, cors);
    if (denied) return denied;
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BYTES) return reply(413, 'Image is over 5 MB.', cors);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return reply(413, 'Image is over 5 MB.', cors);
    const type = sniffImageType(bytes);
    if (!type) return reply(415, 'Only WebP, PNG, JPEG, GIF or AVIF images are stored.', cors);
    if ((await sha256Hex(bytes)) !== checksum) return reply(422, 'Image does not match its checksum.', cors);
    await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: type } });
    return reply(201, `Stored as ${type}.`, cors);
  }

  if (request.method === 'DELETE') {
    if (checksum) {
      const denied = await check(env, token, 'can_write_note', noteId, cors);
      if (denied) return denied;
      await env.IMAGES.delete(key);
      return new Response(null, { status: 204, headers: cors });
    }
    // a whole-page wipe is only for a page already deleted, never a live one
    const page = await pageState(env, token, noteId);
    if (page === 'live') return reply(409, 'That page is not deleted.', cors);
    if (page === 'unknown') return reply(403, 'No access to this page.', cors);
    if (page === 'trashed') {
      const denied = await check(env, token, 'can_write_note', noteId, cors);
      if (denied) return denied;
    }
    await deletePrefix(env.IMAGES, `${noteId}/`);
    return new Response(null, { status: 204, headers: cors });
  }

  return reply(405, 'Method not allowed.', cors);
}

async function serveLink(env: Env, noteId: string, checksum: string, url: URL, cors: Record<string, string>) {
  if (!env.IMAGE_LINK_SECRET) return reply(503, 'Image links are not set up.', cors);
  const exp = url.searchParams.get('exp');
  const result = await checkLink(env.IMAGE_LINK_SECRET, noteId, checksum, exp, url.searchParams.get('sig'));
  if (result === 'bad-signature') return reply(403, 'This image link is not valid.', cors);
  if (result === 'expired') return reply(410, 'This image link has expired.', cors);
  const left = Math.max(0, Math.floor(Number(exp) - Date.now() / 1000));
  return serve(env, `${noteId}/${checksum}`, cors, `private, max-age=${Math.min(left, 3600)}`);
}

async function serve(env: Env, key: string, cors: Record<string, string>, cache: string): Promise<Response> {
  const object = await env.IMAGES.get(key);
  if (!object) return reply(404, 'Image not uploaded yet.', cors);
  return new Response(object.body, {
    headers: {
      ...cors,
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

async function check(env: Env, token: string, fn: string, noteId: string, cors: Record<string, string>) {
  const access = await askSupabase(env, token, fn, noteId);
  if (access === 'yes') return null;
  return access === 'bad-token' ? reply(401, 'Sign in again.', cors) : reply(403, 'No access to this page.', cors);
}

// the caller's own token, so Postgres answers for that person exactly as it does for sync
async function askSupabase(env: Env, token: string, fn: string, noteId: string): Promise<Access> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: supabaseHeaders(env, token),
    body: JSON.stringify({ n: noteId }),
  });
  if (res.status === 401) return 'bad-token';
  if (!res.ok) return 'no';
  return (await res.json()) === true ? 'yes' : 'no';
}

// purged: the row is gone, but its PurgeNote op stays readable to the page's members
async function pageState(env: Env, token: string, noteId: string): Promise<'live' | 'trashed' | 'purged' | 'unknown'> {
  const id = encodeURIComponent(noteId);
  const rows = await selectRows<{ deleted_at: string | null }>(env, token, `notes?id=eq.${id}&select=deleted_at`);
  if (rows.length === 1) return rows[0].deleted_at === null ? 'live' : 'trashed';
  const purge = await selectRows(env, token, `sync_ops?select=seq&entity=eq.note&entity_id=eq.${id}&type=eq.PurgeNote&limit=1`);
  return purge.length ? 'purged' : 'unknown';
}

async function selectRows<T = unknown>(env: Env, token: string, query: string): Promise<T[]> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${query}`, { headers: supabaseHeaders(env, token) });
  if (!res.ok) return [];
  return (await res.json()) as T[];
}

async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    if (page.objects.length) await bucket.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}

function supabaseHeaders(env: Env, token: string): Record<string, string> {
  const apikey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  return { apikey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// one line per request for `wrangler pages deployment tail`; the path only, never the token or sig
async function logRequest(request: Request, res: Response, via: Via, ms: number): Promise<void> {
  if (request.method === 'OPTIONS') return;
  const isJson = res.headers.get('Content-Type')?.startsWith('application/json');
  const reason = isJson ? ((await res.clone().json().catch(() => null)) as { message?: string } | null)?.message : undefined;
  const line = {
    method: request.method,
    path: new URL(request.url).pathname,
    via,
    status: res.status,
    type: isJson ? undefined : res.headers.get('Content-Type') ?? undefined,
    reason,
    ms,
  };
  if (res.status >= 500) console.error('image api', JSON.stringify(line));
  else if (res.status >= 400) console.warn('image api', JSON.stringify(line));
  else console.log('image api', JSON.stringify(line));
}

// only the app's own other origins (desktop, local dev); the website itself is same-origin
function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

function reply(status: number, message: string, cors: Record<string, string>): Response {
  return json(status, { message }, cors);
}
