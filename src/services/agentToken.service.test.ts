import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.fn();
const order = vi.fn();
vi.mock('@/core/auth/supabase', () => ({
  isAuthConfigured: true,
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: () => ({ select: () => ({ order: (...a: unknown[]) => order(...a) }) }),
  },
}));

const { listAgentTokens, createAgentToken, revokeAgentToken, tokenStatus, describeChange, isActiveNow, agentLabel } = await import('./agentToken.service');

describe('connected agents', () => {
  it('names the agents people know', () => {
    expect(agentLabel('claude-code')).toBe('Claude Code');
    expect(agentLabel('Visual Studio Code')).toBe('VS Code (Copilot)');
    expect(agentLabel('gemini-cli-mcp-client')).toBe('Gemini CLI');
    expect(agentLabel('codex-mcp-client')).toBe('Codex');
    expect(agentLabel('my-own-bot')).toBe('my-own-bot');
    expect(agentLabel(null)).toBeNull();
  });

  it('is active now only when used in the last 5 minutes and not revoked or expired', () => {
    const now = 10 * 60 * 1000;
    const t = { lastUsedAt: now - 60_000, revokedAt: null, expiresAt: null };
    expect(isActiveNow(t, now)).toBe(true);
    expect(isActiveNow({ ...t, lastUsedAt: now - 6 * 60_000 }, now)).toBe(false);
    expect(isActiveNow({ ...t, lastUsedAt: null }, now)).toBe(false);
    expect(isActiveNow({ ...t, revokedAt: now - 1 }, now)).toBe(false);
  });
});

describe('describeChange', () => {
  const d = (type: string, entity: string, payload: Record<string, unknown>) => describeChange({ type, entity, payload });
  it('says what an agent did in a short line', () => {
    expect(d('CreateWorkspace', 'workspace', { name: 'Launch', kind: 'shared' })).toBe('Created project “Launch”');
    expect(d('CreateNote', 'note', { title: 'Week plan' })).toBe('Created page “Week plan”');
    expect(d('UpdateNote', 'note', { title: 'Old', archived: true })).toBe('Archived page “Old”');
    expect(d('DeleteNote', 'note', { title: 'Old' })).toBe('Moved page “Old” to Trash');
    expect(d('RestoreNote', 'note', { title: 'Old' })).toBe('Restored page “Old”');
    expect(d('CreateBlock', 'block', { type: 'task', text: 'Call Rahim' })).toBe('Created task “Call Rahim”');
    expect(d('UpdateBlock', 'block', { type: 'task', text: 'Call Rahim' })).toBe('Changed task “Call Rahim”');
    expect(d('DeleteBlock', 'block', { type: 'task', text: 'Call Rahim' })).toBe('Deleted task “Call Rahim”');
    expect(d('CreateBlock', 'block', { type: 'textarea', text: 'Some notes' })).toBe('Created line “Some notes”');
    expect(d('CreateNote', 'note', { title: '' })).toBe('Created page “Untitled”');
  });
});

beforeEach(() => {
  rpc.mockReset();
  order.mockReset();
});

describe('agent tokens', () => {
  it('lists tokens with times as numbers', async () => {
    order.mockResolvedValue({
      data: [{
        id: 't1', name: 'My Claude', prefix: 'nvt_abcd1234', scope: 'write',
        expires_at: '2027-01-01T00:00:00Z', last_used_at: null, revoked_at: null, created_at: '2026-12-12T00:00:00Z',
      }],
      error: null,
    });
    const [t] = await listAgentTokens();
    expect(t).toMatchObject({ id: 't1', name: 'My Claude', scope: 'write', lastUsedAt: null, revokedAt: null });
    expect(t!.expiresAt).toBe(Date.parse('2027-01-01T00:00:00Z'));
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
  });

  it('creates a token and returns it once', async () => {
    rpc.mockResolvedValue({
      data: { id: 't2', token: 'nvt_secret', prefix: 'nvt_secret', scope: 'read', expires_at: null },
      error: null,
    });
    const made = await createAgentToken('Copilot', 'read', null);
    expect(rpc).toHaveBeenCalledWith('create_agent_token', { token_name: 'Copilot', token_scope: 'read', expires_in_days: null });
    expect(made).toEqual({ id: 't2', token: 'nvt_secret', prefix: 'nvt_secret', scope: 'read', expiresAt: null });
  });

  it('passes the database’s own words on when creating fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'you have 20 active agent tokens: revoke one first' } });
    await expect(createAgentToken('x', 'read', 90)).rejects.toThrow('20 active agent tokens');
  });

  it('revokes, and fails when the token is not yours', async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await expect(revokeAgentToken('t1')).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('revoke_agent_token', { token_id: 't1' });

    rpc.mockResolvedValue({ data: false, error: null });
    await expect(revokeAgentToken('someone-elses')).rejects.toThrow('Couldn’t revoke');
  });

  it('tells active, expired and revoked apart', () => {
    const now = 1_000;
    expect(tokenStatus({ expiresAt: null, revokedAt: null }, now)).toBe('active');
    expect(tokenStatus({ expiresAt: 2_000, revokedAt: null }, now)).toBe('active');
    expect(tokenStatus({ expiresAt: 500, revokedAt: null }, now)).toBe('expired');
    expect(tokenStatus({ expiresAt: 2_000, revokedAt: 900 }, now)).toBe('revoked');
  });
});
