import { describe, it, expect } from 'vitest';
import { onRequest } from '../../mcp';
import { testSigningKey } from './testKey';
import type { McpEnv } from './session';

const post = () => new Request('https://x/mcp', { method: 'POST', headers: { Authorization: `Bearer nvt_${'a1'.repeat(32)}` }, body: '{}' });

describe('/mcp setup check', () => {
  it('answers 503, not a generic 500, when the server is missing a setting', async () => {
    const jwk = JSON.stringify((await testSigningKey()).jwk);
    const full: McpEnv = { SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'sb_publishable_x', SUPABASE_JWT_PRIVATE_JWK: jwk };

    for (const env of [
      { ...full, VITE_SUPABASE_ANON_KEY: undefined },
      { ...full, SUPABASE_URL: '' },
      { ...full, SUPABASE_JWT_PRIVATE_JWK: undefined },
      { ...full, SUPABASE_JWT_PRIVATE_JWK: 'an-old-hs256-secret' },
    ]) {
      const res = await onRequest({ request: post(), env });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/not set up/);
    }
  });
});
