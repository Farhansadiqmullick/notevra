import { describe, it, expect } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { bearer, hashToken, signAgentJwt, TOKEN_SHAPE, AGENT_JWT_SECONDS } from './auth';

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

  it('signs a JWT Supabase accepts as the owner, marked as an agent call', async () => {
    const secret = 'super-secret-jwt-token-with-at-least-32-characters-long';
    const now = Date.UTC(2026, 11, 12);
    const jwt = await signAgentJwt(secret, { userId: 'u1', tokenId: 't1', scope: 'read' }, now);
    const [head, body, sig] = jwt.split('.');

    expect(sig).toBe(createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url'));
    expect(JSON.parse(Buffer.from(head!, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(body!, 'base64url').toString());
    expect(claims).toMatchObject({ sub: 'u1', role: 'authenticated', aud: 'authenticated', agent_token_id: 't1', agent_scope: 'read' });
    expect(claims.exp - claims.iat).toBe(AGENT_JWT_SECONDS);
  });
});
