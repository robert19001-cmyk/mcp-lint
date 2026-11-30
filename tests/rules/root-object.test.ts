import { describe, it, expect } from 'vitest';
import { rootObject } from '../../src/rules/root-object.js';
import { LintEngine } from '../../src/core/engine.js';
import type { MCPTool } from '../../src/core/rule.js';

const ctx = { config: {} };
const tool = (inputSchema: unknown, extra: Partial<MCPTool> = {}): MCPTool =>
  ({ name: 't', description: 'T', inputSchema, ...extra }) as MCPTool;

describe('schema/root-object', () => {
  it('accepts type object', () => {
    expect(rootObject.check(tool({ type: 'object' }), ctx)).toEqual([]);
  });

  it('errors on a missing root type and offers a review fix', () => {
    const [d] = rootObject.check(tool({ properties: { a: { type: 'string' } } }), ctx);
    expect(d.severity).toBe('error');
    expect(d.fix?.class).toBe('review');
    expect(d.fix?.apply?.({ properties: {} })).toEqual({ type: 'object', properties: {} });
  });

  it('errors on a non-object root type without a fix', () => {
    const [d] = rootObject.check(tool({ type: 'string' }), ctx);
    expect(d.severity).toBe('error');
    expect(d.fix).toBeUndefined();
  });

  it('only warns for a non-object outputSchema (allowed since 2026-07-28)', () => {
    const t = tool({ type: 'object' }, { outputSchema: { type: 'array', items: { type: 'string' } } });
    const diagnostics = new LintEngine([rootObject], {}).lint([t]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].path).toBe('outputSchema');
    expect(diagnostics[0].severity).toBe('warning');
  });
});
