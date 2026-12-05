// Pure helpers for the image API: what an upload really is, and signed links to one image.

export type ImageType = 'image/webp' | 'image/png' | 'image/jpeg' | 'image/gif' | 'image/avif';

// links last this long; a leaked one dies on its own and a new one is a click away
export const LINK_DAYS = 7;

// the type from the bytes themselves, never the client's header; SVG is never an image here
export function sniffImageType(bytes: ArrayBuffer): ImageType | null {
  const b = new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength));
  const starts = (sig: number[]) => sig.every((x, i) => b[i] === x);
  const tag = (from: number) => String.fromCharCode(...b.slice(from, from + 4));
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'image/webp';
  if (tag(0) === 'GIF8') return 'image/gif';
  if (tag(4) === 'ftyp' && (tag(8) === 'avif' || tag(8) === 'avis')) return 'image/avif';
  return null;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function signLink(secret: string, noteId: string, checksum: string, now = Date.now()) {
  const exp = String(Math.floor(now / 1000) + LINK_DAYS * 86400);
  return { exp, sig: await hmacHex(secret, linkPayload(noteId, checksum, exp)) };
}

export type LinkCheck = 'ok' | 'bad-signature' | 'expired';

export async function checkLink(
  secret: string,
  noteId: string,
  checksum: string,
  exp: string | null,
  sig: string | null,
  now = Date.now(),
): Promise<LinkCheck> {
  if (!exp || !sig || !/^\d{1,12}$/.test(exp) || !/^[a-f0-9]{64}$/.test(sig)) return 'bad-signature';
  const expected = await hmacHex(secret, linkPayload(noteId, checksum, exp));
  if (!sameText(expected, sig)) return 'bad-signature';
  return Number(exp) * 1000 <= now ? 'expired' : 'ok';
}

const linkPayload = (noteId: string, checksum: string, exp: string) => `${noteId}/${checksum}/${exp}`;

async function hmacHex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message))));
}

// constant time, so a wrong signature can't be found byte by byte
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
}
