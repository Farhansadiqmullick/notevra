// The MCP server: the tools an agent can call. One server is built per request, for one session.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AgentSession } from './session';

export const SERVER_INFO = { name: 'notevra', version: '0.1.0' };

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });

export function buildServer(session: AgentSession): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      'Notevra is a notes, tasks and planning app. You act as the person who made this token, with their ' +
      'permissions only. Deleting moves things to Trash; nothing can be deleted forever from here.',
  });

  server.registerTool(
    'whoami',
    {
      title: 'Who am I',
      description: 'Check the connection: which Notevra account this agent works as, and what the token allows.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { data } = await session.db.from('profiles').select('display_name').eq('user_id', session.userId).maybeSingle();
      const who = (data as { display_name?: string } | null)?.display_name || 'your account';
      const access = session.scope === 'write' ? 'read and change' : 'read only';
      return text(`Connected to Notevra as ${who}, with the token “${session.tokenName}” (${access}).`);
    },
  );

  return server;
}
