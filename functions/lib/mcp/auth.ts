// Agent tokens for the MCP server: read, hash, and sign the short-lived JWT that acts as the owner.

/** What create_agent_token makes: nvt_ and 64 hex characters. Anything else is refused unread. */
export const TOKEN_SHAPE = /^nvt_[a-f0-9]{64}$/;

/** How long one agent JWT lasts. Each MCP request signs a fresh one. */
export const AGENT_JWT_SECONDS = 300;

export type AgentScope = 'read' | 'write';

export function bearer(request: Request): string | null {
  const m = request.headers.get('Authorization')?.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1]! : null;
}

/** SHA-256 of the token as hex: the same as encode(sha256(convert_to(token, 'UTF8')), 'hex') in SQL. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const b64url = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const b64json = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

export type SigningKey = JsonWebKey & { kid: string };

/** The ES256 private key from SUPABASE_JWT_PRIVATE_JWK, or null when it is missing or not one. */
export function parseSigningKey(raw: string | undefined): SigningKey | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    // a pasted signing_keys.json is an array of one key
    const jwk = Array.isArray(parsed) ? parsed[0] : parsed;
    return jwk?.kty === 'EC' && jwk.crv === 'P-256' && jwk.d && jwk.kid ? jwk : null;
  } catch {
    return null;
  }
}

/**
 * A Supabase JWT for the token's owner, signed ES256 with the project's imported signing key.
 * `agent_token_id` marks it as an agent call: the database then refuses token management to it.
 */
export async function signAgentJwt(
  jwk: SigningKey,
  who: { userId: string; tokenId: string; scope: AgentScope },
  now = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  const head = b64json({ alg: 'ES256', typ: 'JWT', kid: jwk.kid });
  const body = b64json({
    sub: who.userId,
    role: 'authenticated',
    aud: 'authenticated',
    iat,
    exp: iat + AGENT_JWT_SECONDS,
    agent_token_id: who.tokenId,
    agent_scope: who.scope,
  });
  const { kty, crv, x, y, d } = jwk;
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  // WebCrypto returns ECDSA as raw r||s, which is already the JWS format
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}
