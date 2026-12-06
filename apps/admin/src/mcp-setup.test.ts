// M41: the token panel's instructions for adding the MCP endpoint to Claude.
import { describe, expect, it } from 'vitest';

import { claudeCodeCommand, claudeDesktopConfig, mcpUrl } from './TokensPanel';

describe('MCP setup', () => {
  it('points at /mcp on the configured origin', () => {
    expect(mcpUrl('https://days.example.com')).toBe('https://days.example.com/mcp');
  });

  it('gives Claude Code one command with the token in a header', () => {
    expect(claudeCodeCommand('https://days.example.com', 'dmk_abc')).toBe(
      'claude mcp add --transport http daymark https://days.example.com/mcp --header "Authorization: Bearer dmk_abc"',
    );
  });

  it('gives Claude Desktop a config that bridges with mcp-remote', () => {
    const config = JSON.parse(claudeDesktopConfig('https://days.example.com', 'dmk_abc')) as {
      mcpServers: { daymark: { command: string; args: string[]; env: Record<string, string> } };
    };
    expect(config.mcpServers.daymark.args).toContain('https://days.example.com/mcp');
    expect(config.mcpServers.daymark.env.DAYMARK_TOKEN).toBe('Bearer dmk_abc');
  });
});
