import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { bearer, hashToken, parseSigningKey, signAgentJwt, TOKEN_SHAPE, AGENT_JWT_SECONDS } from './auth';
import { testSigningKey } from './testKey';

const TOKEN = 'nvt_' + 'a1'.repeat(32);

describe('agent token helpers', () => {
  it('reads the bearer token', () => {
    const req = (h?: string) => new Request('https://x/mcp', { headers: h ? { Authorization: h } : {} });
    expect(bearer(req(`Bearer ${TOKEN}`))).toBe(TOKEN);
    expect(bearer(req(`bearer ${TOKEN}`))).toBe(TOKEN);
    expect(bearer(req('Basic abc'))).toBeNull();
    expect(bearer(req())).toBeNull();
  });

  it('accepts only the shape create_agent_token makes', () => {
    expect(TOKEN_SHAPE.test(TOKEN)).toBe(true);
    expect(TOKEN_SHAPE.test('nvt_short')).toBe(false);
    expect(TOKEN_SHAPE.test(TOKEN.toUpperCase())).toBe(false);
    expect(TOKEN_SHAPE.test('eyJhbGciOi.a.b')).toBe(false);
  });

  it('hashes like the database does', async () => {
    expect(await hashToken(TOKEN)).toBe(createHash('sha256').update(TOKEN, 'utf8').digest('hex'));
  });

  it('reads the signing key from the secret, as an object or a signing_keys.json array', async () => {
    const { jwk } = await testSigningKey();
    expect(parseSigningKey(JSON.stringify(jwk))?.kid).toBe('test-kid');
    expect(parseSigningKey(JSON.stringify([jwk]))?.kid).toBe('test-kid');
    const { d: _private, ...publicOnly } = jwk;
    expect(parseSigningKey(JSON.stringify(publicOnly))).toBeNull();
    expect(parseSigningKey(JSON.stringify({ ...jwk, kid: undefined }))).toBeNull();
    expect(parseSigningKey('super-secret-jwt-token-with-at-least-32-characters-long')).toBeNull();
    expect(parseSigningKey(undefined)).toBeNull();
  });

  it('signs an ES256 JWT Supabase accepts as the owner, marked as an agent call', async () => {
    const { jwk, publicKey } = await testSigningKey();
    const now = Date.UTC(2026, 11, 12);
    const jwt = await signAgentJwt(jwk, { userId: 'u1', tokenId: 't1', scope: 'read' }, now);
    const [head, body, sig] = jwt.split('.');

    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, publicKey, Buffer.from(sig!, 'base64url'), new TextEncoder().encode(`${head}.${body}`));
    expect(valid).toBe(true);
    expect(JSON.parse(Buffer.from(head!, 'base64url').toString())).toEqual({ alg: 'ES256', typ: 'JWT', kid: 'test-kid' });
    const claims = JSON.parse(Buffer.from(body!, 'base64url').toString());
    expect(claims).toMatchObject({ sub: 'u1', role: 'authenticated', aud: 'authenticated', agent_token_id: 't1', agent_scope: 'read' });
    expect(claims.exp - claims.iat).toBe(AGENT_JWT_SECONDS);
  });
});
