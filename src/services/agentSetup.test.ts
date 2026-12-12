import { describe, it, expect, vi, afterEach } from 'vitest';
import { agentSetup, mcpServerUrl, AGENTS } from './agentSetup';

const URL_ = 'https://notevra.example/mcp';
const TOKEN = 'nvt_' + 'ab'.repeat(32);

afterEach(() => vi.unstubAllEnvs());

describe('agent setup', () => {
  it('covers Claude, Copilot, Gemini and Codex', () => {
    expect(AGENTS.map((a) => a.id)).toEqual(['claude', 'copilot', 'gemini', 'codex']);
  });

  it('gives Claude Code a one-line command', () => {
    expect(agentSetup('claude', URL_, TOKEN).text).toBe(
      `claude mcp add --transport http notevra ${URL_} --header "Authorization: Bearer ${TOKEN}"`,
    );
  });

  it('gives Copilot and Gemini valid JSON with the address and token', () => {
    const copilot = JSON.parse(agentSetup('copilot', URL_, TOKEN).text);
    expect(copilot.servers.notevra).toEqual({ type: 'http', url: URL_, headers: { Authorization: `Bearer ${TOKEN}` } });
    const gemini = JSON.parse(agentSetup('gemini', URL_, TOKEN).text);
    expect(gemini.mcpServers.notevra).toEqual({ httpUrl: URL_, headers: { Authorization: `Bearer ${TOKEN}` } });
  });

  it('gives Codex a TOML table', () => {
    const t = agentSetup('codex', URL_, TOKEN).text;
    expect(t).toContain('[mcp_servers.notevra]');
    expect(t).toContain(`url = "${URL_}"`);
    expect(t).toContain(`"Authorization" = "Bearer ${TOKEN}"`);
  });

  it('uses VITE_MCP_URL when set, without a trailing slash', () => {
    vi.stubEnv('VITE_MCP_URL', 'http://127.0.0.1:8788/mcp/');
    expect(mcpServerUrl()).toBe('http://127.0.0.1:8788/mcp');
  });
});
