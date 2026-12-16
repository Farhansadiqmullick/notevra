import { describe, it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildServer } from './server';
import type { AgentSession } from './session';

// just enough of a Supabase client for a profile lookup
function fakeDb(displayName: string | null): SupabaseClient {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: displayName === null ? null : { display_name: displayName }, error: null }),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

async function connect(session: AgentSession) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildServer(session).connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

const session = (over: Partial<AgentSession> = {}): AgentSession => ({
  userId: 'u1', tokenId: 't1', tokenName: 'My Claude', scope: 'write', db: fakeDb('Anik'), ...over,
});

describe('MCP server', () => {
  it('introduces itself as notevra', async () => {
    const client = await connect(session());
    expect(client.getServerVersion()?.name).toBe('notevra');
  });

  it('lists whoami as a read-only tool', async () => {
    const { tools } = await (await connect(session())).listTools();
    const whoami = tools.find((t) => t.name === 'whoami');
    expect(whoami?.annotations?.readOnlyHint).toBe(true);
  });

  it('lists every tool', async () => {
    const { tools } = await (await connect(session())).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_comment', 'archive_page', 'archive_task', 'assign_task', 'complete_task', 'create_page', 'create_project', 'create_task',
      'delete_page', 'delete_task', 'get_page', 'list_members', 'list_pages', 'list_projects', 'list_tasks', 'move_page', 'restore_page',
      'restore_task', 'set_page_text', 'update_task', 'whoami',
    ]);
  });

  it('a read-only token can’t change anything', async () => {
    const client = await connect(session({ scope: 'read' }));
    for (const [name, args] of [
      ['create_project', { name: 'X' }], ['create_page', { title: 'Y', project_id: 'p1' }],
      ['create_task', { page_id: 'n1', text: 'Z' }], ['update_task', { task_id: 't1', text: 'Z' }],
      ['complete_task', { task_id: 't1' }], ['assign_task', { task_id: 't1', assignee: 'me' }],
      ['archive_task', { task_id: 't1' }], ['delete_task', { task_id: 't1' }],
      ['archive_page', { page_id: 'n1' }], ['delete_page', { page_id: 'n1' }],
      ['restore_task', { task_id: 't1' }], ['restore_page', { page_id: 'n1' }],
      ['move_page', { page_id: 'n1', project_id: 'w2' }], ['add_comment', { page_id: 'n1', text: 'Hi' }],
      ['set_page_text', { page_id: 'n1', text: 'Rules' }],
    ] as const) {
      const res = await client.callTool({ name, arguments: args });
      expect(res.isError).toBe(true);
      expect((res.content as { text: string }[])[0]!.text).toContain('read only');
    }
  });

  it('whoami says who the agent works as and what it may do', async () => {
    const res = await (await connect(session())).callTool({ name: 'whoami', arguments: {} });
    expect((res.content as { text: string }[])[0]!.text).toBe('Connected to Notevra as Anik, with the token “My Claude” (read and change).');

    const ro = await (await connect(session({ scope: 'read', tokenName: 'Gemini', db: fakeDb(null) }))).callTool({ name: 'whoami', arguments: {} });
    expect((ro.content as { text: string }[])[0]!.text).toBe('Connected to Notevra as your account, with the token “Gemini” (read only).');
  });
});
