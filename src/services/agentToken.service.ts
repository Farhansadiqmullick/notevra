// Agent tokens: keys a person makes so an AI agent can work in Notevra for them over MCP.
// The server keeps only a hash; the token itself is returned once, by createAgentToken.
import { supabase, isAuthConfigured } from '@/core/auth/supabase';
import { logger } from '@/core/logging/logger';

const log = logger.scoped('agentTokens');

export type AgentScope = 'read' | 'write';

export interface AgentToken {
  id: string;
  name: string;
  /** the first characters of the token, so a person can tell their tokens apart */
  prefix: string;
  scope: AgentScope;
  expiresAt: number | null;
  lastUsedAt: number | null;
  revokedAt: number | null;
  createdAt: number;
  /** the name the agent gave when it connected, e.g. claude-code; null until it has */
  clientName: string | null;
}

export interface NewAgentToken {
  id: string;
  /** shown once; nobody can read it again, not even its owner */
  token: string;
  prefix: string;
  scope: AgentScope;
  expiresAt: number | null;
}

export type AgentTokenStatus = 'active' | 'expired' | 'revoked';

interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  scope: AgentScope;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
  client_name: string | null;
}

const ms = (iso: string | null): number | null => (iso ? Date.parse(iso) : null);

/** A token counts as in use if its agent made a request this recently. */
export const ACTIVE_MS = 5 * 60 * 1000;

export function isActiveNow(t: Pick<AgentToken, 'lastUsedAt' | 'revokedAt' | 'expiresAt'>, now = Date.now()): boolean {
  return tokenStatus(t, now) === 'active' && t.lastUsedAt !== null && now - t.lastUsedAt < ACTIVE_MS;
}

// what agents call themselves when they connect, and how people know them
const CLIENT_LABELS: [RegExp, string][] = [
  [/claude-code|claude code/i, 'Claude Code'],
  [/claude/i, 'Claude'],
  [/visual studio code|vscode|copilot/i, 'VS Code (Copilot)'],
  [/gemini/i, 'Gemini CLI'],
  [/codex/i, 'Codex'],
  [/cursor/i, 'Cursor'],
];

/** A readable name for the connected agent: known ones by name, anything else as it called itself. */
export function agentLabel(clientName: string | null): string | null {
  if (!clientName) return null;
  return CLIENT_LABELS.find(([re]) => re.test(clientName))?.[1] ?? clientName;
}

export function tokenStatus(t: Pick<AgentToken, 'expiresAt' | 'revokedAt'>, now = Date.now()): AgentTokenStatus {
  if (t.revokedAt !== null) return 'revoked';
  if (t.expiresAt !== null && t.expiresAt <= now) return 'expired';
  return 'active';
}

function client() {
  if (!isAuthConfigured || !supabase) throw new Error('Agent tokens need an account. Sign in first.');
  return supabase;
}

/** Your tokens, newest first: active, expired and revoked. */
export async function listAgentTokens(): Promise<AgentToken[]> {
  const { data, error } = await client()
    .from('agent_tokens')
    .select('id, name, prefix, scope, expires_at, last_used_at, revoked_at, created_at, client_name')
    .order('created_at', { ascending: false });
  if (error) {
    log.warn('list failed', { detail: error.message });
    throw new Error('Couldn’t load your agent tokens.');
  }
  return (data as TokenRow[]).map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    scope: r.scope,
    expiresAt: ms(r.expires_at),
    lastUsedAt: ms(r.last_used_at),
    revokedAt: ms(r.revoked_at),
    createdAt: ms(r.created_at)!,
    clientName: r.client_name ?? null,
  }));
}

/** Make a token. `days` null means it never expires. */
export async function createAgentToken(name: string, scope: AgentScope, days: number | null): Promise<NewAgentToken> {
  const { data, error } = await client().rpc('create_agent_token', {
    token_name: name,
    token_scope: scope,
    expires_in_days: days,
  });
  if (error) {
    log.warn('create failed', { detail: error.message });
    // the database words these for people (name length, the 20-token limit…)
    throw new Error(error.message || 'Couldn’t create the token.');
  }
  const d = data as { id: string; token: string; prefix: string; scope: AgentScope; expires_at: string | null };
  return { id: d.id, token: d.token, prefix: d.prefix, scope: d.scope, expiresAt: ms(d.expires_at) };
}

export interface AgentChange {
  at: number;
  /** "Created task “Call Rahim”" */
  text: string;
}

interface ChangeRow {
  type: string;
  entity: string;
  payload: { type?: string; text?: string | null; title?: string; name?: string; archived?: boolean; checked?: boolean } | null;
  created_at: string;
}

/** One logged change as a short line. Block changes name tasks as tasks and anything else as a line. */
export function describeChange(r: Pick<ChangeRow, 'type' | 'entity' | 'payload'>): string {
  const p = r.payload ?? {};
  const quote = (s: string | null | undefined) => `“${(s ?? '').trim().slice(0, 60) || 'Untitled'}”`;
  if (r.entity === 'workspace') return `Created project ${quote(p.name)}`;
  if (r.entity === 'note') {
    const page = `page ${quote(p.title)}`;
    if (r.type === 'CreateNote') return `Created ${page}`;
    if (r.type === 'DeleteNote') return `Moved ${page} to Trash`;
    if (r.type === 'RestoreNote') return `Restored ${page}`;
    return p.archived ? `Archived ${page}` : `Changed ${page}`;
  }
  const what = `${p.type === 'task' ? 'task' : 'line'} ${quote(p.text)}`;
  if (r.type === 'CreateBlock') return `Created ${what}`;
  if (r.type === 'DeleteBlock') return `Deleted ${what}`;
  if (r.type === 'RestoreBlock') return `Restored ${what}`;
  return `Changed ${what}`;
}

/** What an agent did with this token, newest first: read from the server's change log. */
export async function listAgentChanges(tokenId: string, limit = 10): Promise<AgentChange[]> {
  const c = client();
  const { data: who } = await c.auth.getUser();
  const { data, error } = await c
    .from('sync_ops')
    .select('type, entity, payload, created_at')
    .eq('actor_id', who.user?.id ?? '')
    .eq('device_id', `agent:${tokenId}`)
    .order('seq', { ascending: false })
    .limit(limit);
  if (error) {
    log.warn('changes failed', { tokenId, detail: error.message });
    throw new Error('Couldn’t load what this agent changed.');
  }
  return (data as ChangeRow[]).map((r) => ({ at: Date.parse(r.created_at), text: describeChange(r) }));
}

/** Revoke a token. The agent's next call is refused. */
export async function revokeAgentToken(id: string): Promise<void> {
  const { data, error } = await client().rpc('revoke_agent_token', { token_id: id });
  if (error || data !== true) {
    log.warn('revoke failed', { id, detail: error?.message });
    throw new Error('Couldn’t revoke the token.');
  }
}
