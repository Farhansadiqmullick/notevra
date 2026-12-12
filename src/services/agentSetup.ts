// Ready-to-paste setup for each agent, with the Notevra MCP address and the new token filled in.
import { isDesktopApp } from '@/core/auth/desktopAuthLink';
import { LIVE_SITE } from '@/core/media/remoteImages';

export type AgentKind = 'claude' | 'copilot' | 'gemini' | 'codex';

export interface AgentSetup {
  label: string;
  /** where to paste it, in one line */
  where: string;
  text: string;
}

export const AGENTS: { id: AgentKind; label: string }[] = [
  { id: 'claude', label: 'Claude Code' },
  { id: 'copilot', label: 'GitHub Copilot' },
  { id: 'gemini', label: 'Gemini CLI' },
  { id: 'codex', label: 'Codex' },
];

/** The address agents connect to: VITE_MCP_URL in dev, the live site from the desktop app, else this site. */
export function mcpServerUrl(): string {
  const override = import.meta.env.VITE_MCP_URL?.trim().replace(/\/+$/, '');
  if (override) return override;
  return `${isDesktopApp() ? LIVE_SITE : window.location.origin}/mcp`;
}

export function agentSetup(kind: AgentKind, url: string, token: string): AgentSetup {
  const auth = `Bearer ${token}`;
  switch (kind) {
    case 'claude':
      return {
        label: 'Claude Code',
        where: 'Run this in a terminal, then start Claude Code.',
        text: `claude mcp add --transport http notevra ${url} --header "Authorization: ${auth}"`,
      };
    case 'copilot':
      return {
        label: 'GitHub Copilot',
        where: 'In VS Code: Command Palette → “MCP: Open User Configuration”, paste it in, then use Copilot Chat in Agent mode.',
        text: JSON.stringify({ servers: { notevra: { type: 'http', url, headers: { Authorization: auth } } } }, null, 2),
      };
    case 'gemini':
      return {
        label: 'Gemini CLI',
        where: 'Add it to ~/.gemini/settings.json, then start Gemini CLI.',
        text: JSON.stringify({ mcpServers: { notevra: { httpUrl: url, headers: { Authorization: auth } } } }, null, 2),
      };
    case 'codex':
      return {
        label: 'Codex',
        where: 'Add it to ~/.codex/config.toml, then start Codex.',
        text: `[mcp_servers.notevra]\nurl = "${url}"\nhttp_headers = { "Authorization" = "${auth}" }`,
      };
  }
}
