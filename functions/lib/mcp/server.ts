// The MCP server: the tools an agent can call. One server is built per request, for one session.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AgentSession } from './session';
import type { ToolContext } from './tools/shared';
import { registerPageTools } from './tools/pageTools';
import { registerTaskTools } from './tools/taskTools';
import { registerRemoveTools } from './tools/removeTools';
import { registerProjectTools } from './tools/projectTools';

export const SERVER_INFO = { name: 'notevra', version: '0.3.0' };

export function buildServer(session: AgentSession): McpServer {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      'Notevra is a notes, tasks and planning app. You act as the person who made this token, with their ' +
      'permissions only. Start with list_projects to find ids. Deleting moves things to Trash; nothing can be ' +
      'deleted forever from here. Changes reach the person’s devices on their next sync.',
  });

  const ctx: ToolContext = {
    server,
    session,
    db: session.db,
    userId: session.userId,
    device: `agent:${session.tokenId}`,
    canWrite: session.scope === 'write',
  };
  registerPageTools(ctx);
  registerTaskTools(ctx);
  registerRemoveTools(ctx);
  registerProjectTools(ctx);

  return server;
}
