// Shared note images in R2, permissions from Supabase — routes in design/issue-queue-2026-12.md #11

interface R2ObjectBody {
  body: ReadableStream;
}
interface R2Objects {
  objects: { key: string }[];
  truncated: boolean;
  cursor?: string;
}
interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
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

export async function onRequest({ request, env, params }: Context): Promise<Response> {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const parts = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const [noteId, checksum] = parts;
  if (parts.length < 1 || parts.length > 2 || !NOTE_ID.test(noteId)) return reply(400, 'Bad image path.', cors);
  if (checksum !== undefined && !CHECKSUM.test(checksum)) return reply(400, 'Bad image checksum.', cors);

  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return reply(401, 'Sign in to use images.', cors);

  const key = `${noteId}/${checksum}.webp`;

  if (request.method === 'GET' && checksum) {
    const denied = await check(env, token, 'owns_note', noteId, cors);
    if (denied) return denied;
    const object = await env.IMAGES.get(key);
    if (!object) return reply(404, 'Image not uploaded yet.', cors);
    return new Response(object.body, {
      headers: { ...cors, 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' },
    });
  }

  if (request.method === 'PUT' && checksum) {
    const denied = await check(env, token, 'can_write_note', noteId, cors);
    if (denied) return denied;
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BYTES) return reply(413, 'Image is over 5 MB.', cors);
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return reply(413, 'Image is over 5 MB.', cors);
    if (!isWebp(bytes)) return reply(415, 'Only WebP images are stored.', cors);
    if ((await sha256Hex(bytes)) !== checksum) return reply(422, 'Image does not match its checksum.', cors);
    await env.IMAGES.put(key, bytes, { httpMetadata: { contentType: 'image/webp' } });
    return reply(201, 'Stored.', cors);
  }

  if (request.method === 'DELETE') {
    const denied = await check(env, token, 'can_write_note', noteId, cors);
    if (denied) return denied;
    if (checksum) {
      await env.IMAGES.delete(key);
      return new Response(null, { status: 204, headers: cors });
    }
    // a whole-page wipe is only for a page already deleted, never a live one
    if (!(await pageDeleted(env, token, noteId))) return reply(409, 'That page is not deleted.', cors);
    await deletePrefix(env.IMAGES, `${noteId}/`);
    return new Response(null, { status: 204, headers: cors });
  }

  return reply(405, 'Method not allowed.', cors);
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

async function pageDeleted(env: Env, token: string, noteId: string): Promise<boolean> {
  const url = `${env.SUPABASE_URL}/rest/v1/notes?id=eq.${encodeURIComponent(noteId)}&select=deleted_at`;
  const res = await fetch(url, { headers: supabaseHeaders(env, token) });
  if (!res.ok) return false;
  const rows = (await res.json()) as { deleted_at: string | null }[];
  return rows.length === 1 && rows[0].deleted_at !== null;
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

// RIFF....WEBP
function isWebp(bytes: ArrayBuffer): boolean {
  const b = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
  const tag = (from: number) => String.fromCharCode(...b.slice(from, from + 4));
  return b.length === 12 && tag(0) === 'RIFF' && tag(8) === 'WEBP';
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('');
}

// only the app's own other origins (desktop, local dev); the website itself is same-origin
function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function reply(status: number, message: string, cors: Record<string, string>): Response {
  return new Response(JSON.stringify({ message }), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}
