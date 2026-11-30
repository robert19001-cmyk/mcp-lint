import { describe, expect, it } from 'vitest';
import type { MCPTool, RuleContext } from '../../src/core/rule.js';
import { duplicateNameDiagnostics, serverCollisionDiagnostics, toolNameClientSafe } from '../../src/rules/tool-name.js';

const ctx: RuleContext = { config: {} };
const tool = (name: string): MCPTool => ({
  name,
  description: 'A tool',
  inputSchema: { type: 'object' },
});

describe('tool-name/client-safe', () => {
  it('accepts a letter, digits, underscores, and hyphens', () => {
    expect(toolNameClientSafe.check(tool('search_files'), ctx)).toHaveLength(0);
    expect(toolNameClientSafe.check(tool('read-file-2'), ctx)).toHaveLength(0);
  });

  it('rejects a space, a slash, an empty name, and a name longer than 128 characters', () => {
    for (const name of ['search files', 'repo/read', '', 'a'.repeat(129)]) {
      const diagnostics = toolNameClientSafe.check(tool(name), ctx);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.severity).toBe('error');
      expect(diagnostics[0]?.path).toBe('name');
    }
  });

  // Changed in 1.1: MCP spec 2025-11-25 allows '.' and up to 128 characters.
  // Anthropic rejects '.', OpenAI stops at 64, so these are client warnings, not errors.
  it('warns, not errors, on a dot or a 65-128 character name', () => {
    const dotted = toolNameClientSafe.check(tool('multi.tool'), ctx);
    expect(dotted[0]?.severity).toBe('warning');
    expect(dotted[0]?.clients).toEqual(['claude', 'openai']);
    const long = toolNameClientSafe.check(tool('a'.repeat(65)), ctx);
    expect(long[0]?.severity).toBe('warning');
    expect(long[0]?.clients).toEqual(['openai']);
    expect(toolNameClientSafe.check(tool('a'.repeat(64)), ctx)).toEqual([]);
  });

  it('warns when a safe name starts with a digit', () => {
    const diagnostics = toolNameClientSafe.check(tool('9tools'), ctx);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.severity).toBe('warning');
    expect(diagnostics[0]?.clients).toEqual(['gemini']);
  });

  it('reports only names that occur more than once', () => {
    const diagnostics = duplicateNameDiagnostics([
      tool('search'),
      tool('read'),
      tool('search'),
      tool('search'),
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.toolName).toBe('search');
    expect(diagnostics[0]?.message).toContain('3 times');
  });

  it('reports a name owned by two servers once', () => {
    const diagnostics = serverCollisionDiagnostics([
      { serverName: 'beta', toolNames: ['search', 'search'] },
      { serverName: 'alpha', toolNames: ['search', 'read'] },
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.message).toContain('beta, alpha');
  });
});
