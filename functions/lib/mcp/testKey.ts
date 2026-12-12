// Test-only: a throwaway ES256 signing key and its public half.
import type { SigningKey } from './auth';

export async function testSigningKey(): Promise<{ jwk: SigningKey; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.privateKey)), kid: 'test-kid' };
  return { jwk, publicKey: pair.publicKey };
}
