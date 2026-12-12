// Agent tokens for the MCP server: read the token off a request, hash it the way the database does,
// and sign the short-lived JWT that lets the server talk to Supabase as the token's owner.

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

/**
 * A Supabase JWT for the token's owner, signed with the project's JWT secret (HS256).
 * `agent_token_id` marks it as an agent call: the database then refuses token management to it.
 */
export async function signAgentJwt(
  secret: string,
  who: { userId: string; tokenId: string; scope: AgentScope },
  now = Date.now(),
): Promise<string> {
  const iat = Math.floor(now / 1000);
  const head = b64json({ alg: 'HS256', typ: 'JWT' });
  const body = b64json({
    sub: who.userId,
    role: 'authenticated',
    aud: 'authenticated',
    iat,
    exp: iat + AGENT_JWT_SECONDS,
    agent_token_id: who.tokenId,
    agent_scope: who.scope,
  });
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}
