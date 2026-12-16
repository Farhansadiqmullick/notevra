// What every group of MCP tools shares: the session's context, results, and the read-only refusal.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { NotevraError } from '../notevra';
import type { AgentSession } from '../session';

export const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

export type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };
export const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] });
export const problem = (t: string): Result => ({ content: [{ type: 'text', text: t }], isError: true });

export const READ_ONLY_REFUSAL =
  'This token is read only, so it can’t change anything. Make a “Read and change” token in Notevra → Settings → Connected agents.';

/** Runs a tool body, turning Notevra's refusals into a message the agent can show. */
export async function run(body: () => Promise<Result>): Promise<Result> {
  try {
    return await body();
  } catch (e) {
    if (e instanceof NotevraError) return problem(e.message);
    throw e;
  }
}

export const PAGE_TYPES = ['single', 'planning', 'archive'] as const;

export interface ToolContext {
  server: McpServer;
  session: AgentSession;
  db: SupabaseClient;
  userId: string;
  device: string;
  canWrite: boolean;
}
