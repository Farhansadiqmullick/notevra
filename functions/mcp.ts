// POST /mcp — the Notevra MCP server, so AI agents can work in Notevra for a person. See functions/lib/mcp/.
// Stateless: every request carries the agent token, is checked, and gets its own server and transport.
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { bearer } from './lib/mcp/auth';
import { authenticate, isConfigured, OVER_LIMIT, type McpEnv } from './lib/mcp/session';
import { buildServer } from './lib/mcp/server';
import type { SupabaseClient } from '@supabase/supabase-js';

interface Context {
  request: Request;
  env: McpEnv;
}

function refuse(status: number, message: string): Response {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (status === 401) headers['WWW-Authenticate'] = 'Bearer realm="notevra", error="invalid_token"';
  if (status === 429) headers['Retry-After'] = '60';
  return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }), { status, headers });
}

/** On an `initialize` request, save the client's name (e.g. "claude-code") on the token. Never fails the request. */
async function recordClient(request: Request, db: SupabaseClient): Promise<void> {
  if (request.method !== 'POST') return;
  try {
    const body = (await request.clone().json()) as { method?: string; params?: { clientInfo?: { name?: unknown } } };
    const name = body?.method === 'initialize' ? body.params?.clientInfo?.name : undefined;
    if (typeof name === 'string' && name.trim()) await db.rpc('set_agent_client', { client: name.trim().slice(0, 80) });
  } catch {
    // a body that isn't JSON is the transport's to refuse, not ours
  }
}

export async function onRequest({ request, env }: Context): Promise<Response> {
  try {
    if (!isConfigured(env)) return refuse(503, 'Agent access is not set up on this server yet.');

    const token = bearer(request);
    if (!token) return refuse(401, 'Add your Notevra agent token: Authorization: Bearer nvt_…');
    const session = await authenticate(env, token);
    if (!session) return refuse(401, 'This agent token is wrong, expired or revoked. Make a new one in Notevra → Settings → Connected agents.');
    if (session === OVER_LIMIT) return refuse(429, 'Too many requests: an agent token can make 60 a minute. Wait a minute and try again.');

    // an agent names itself when it connects; keep it so Settings can show which agent this is
    await recordClient(request, session.db);

    const server = buildServer(session);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (e) {
    console.error('mcp failed', e instanceof Error ? e.message : String(e));
    return refuse(500, 'Notevra couldn’t handle that request. Try again.');
  }
}
