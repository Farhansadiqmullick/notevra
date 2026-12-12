// Who is calling: turn an agent token into a session that acts as its owner, with their permissions only.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { hashToken, parseSigningKey, signAgentJwt, TOKEN_SHAPE, type AgentScope } from './auth';

export interface McpEnv {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string; // the Pages secret production already has
  /** the ES256 private JWK imported as a Supabase signing key */
  SUPABASE_JWT_PRIVATE_JWK?: string;
}

export interface AgentSession {
  userId: string;
  tokenId: string;
  tokenName: string;
  scope: AgentScope;
  /** a Supabase client that is the token's owner: every RLS rule and role check applies */
  db: SupabaseClient;
}

export const anonKey = (env: McpEnv) => env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? '';

/** True when the server has everything it needs to sign agents in. */
export const isConfigured = (env: McpEnv) =>
  Boolean(env.SUPABASE_URL && anonKey(env) && parseSigningKey(env.SUPABASE_JWT_PRIVATE_JWK));

interface TokenHit {
  token_id: string;
  user_id: string;
  scope: AgentScope;
  name: string;
  /** more than 60 requests in the last minute (agent_token_auth counts them) */
  over_limit?: boolean;
}

/** Returned instead of a session when the token is over its request limit. */
export const OVER_LIMIT = 'over_limit' as const;

/** The session for this token; null when it is malformed, unknown, revoked or expired; OVER_LIMIT when it is busy. */
export async function authenticate(env: McpEnv, token: string, now = Date.now()): Promise<AgentSession | typeof OVER_LIMIT | null> {
  const key = parseSigningKey(env.SUPABASE_JWT_PRIVATE_JWK);
  if (!TOKEN_SHAPE.test(token) || !key) return null;

  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/agent_token_auth`, {
    method: 'POST',
    headers: { apikey: anonKey(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ token_hash: await hashToken(token) }),
  });
  if (!res.ok) throw new Error(`token lookup failed: ${res.status}`);
  const [hit] = (await res.json()) as TokenHit[];
  if (!hit) return null;
  if (hit.over_limit) return OVER_LIMIT;

  const jwt = await signAgentJwt(key, { userId: hit.user_id, tokenId: hit.token_id, scope: hit.scope }, now);
  const db = createClient(env.SUPABASE_URL, anonKey(env), {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { userId: hit.user_id, tokenId: hit.token_id, tokenName: hit.name, scope: hit.scope, db };
}
