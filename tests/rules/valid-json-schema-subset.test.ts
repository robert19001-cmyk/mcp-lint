import { describe, it, expect } from 'vitest';
import { validJsonSchemaSubset } from '../../src/rules/valid-json-schema-subset.js';
import type { MCPTool, RuleContext } from '../../src/core/rule.js';

const ctx: RuleContext = { config: {} };
const makeTool = (inputSchema: MCPTool['inputSchema']): MCPTool => ({
  name: 'test-tool', description: 'Test', inputSchema,
});

describe('valid-json-schema-subset', () => {
  it('returns no diagnostics for simple valid schema', () => {
    const tool = makeTool({
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number', enum: [10, 20, 50] },
      },
      required: ['query'],
    });
    expect(validJsonSchemaSubset.check(tool, ctx)).toHaveLength(0);
  });

  it('returns no diagnostics for internal $ref', () => {
    const tool = makeTool({
      type: 'object',
      $defs: { Foo: { type: 'string' } },
      properties: { bar: { $ref: '#/$defs/Foo' } },
    });
    expect(validJsonSchemaSubset.check(tool, ctx)).toHaveLength(0);
  });

  it('detects oneOf', () => {
    const tool = makeTool({
      type: 'object',
      properties: {
        val: { oneOf: [{ type: 'string' }, { type: 'number' }] },
      },
    });
    const diagnostics = validJsonSchemaSubset.check(tool, ctx);
    expect(diagnostics.some(d => d.message.includes('oneOf'))).toBe(true);
  });

  it('detects if/then/else', () => {
    const tool = makeTool({
      type: 'object',
      if: { properties: { mode: { const: 'advanced' } } },
      then: { required: ['extra'] },
    });
    const diagnostics = validJsonSchemaSubset.check(tool, ctx);
    expect(diagnostics.some(d => d.message.includes('"if"'))).toBe(true);
    expect(diagnostics.some(d => d.message.includes('"then"'))).toBe(true);
  });

  it('detects external $ref', () => {
    const tool = makeTool({
      type: 'object',
      properties: {
        addr: { $ref: 'https://example.com/schemas/address.json' },
      },
    });
    const diagnostics = validJsonSchemaSubset.check(tool, ctx);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain('External $ref');
  });

  it('detects $dynamicRef', () => {
    const tool = makeTool({ $dynamicRef: '#meta' });
    const diagnostics = validJsonSchemaSubset.check(tool, ctx);
    expect(diagnostics.some(d => d.message.includes('$dynamicRef'))).toBe(true);
  });
});

describe('valid-json-schema-subset evidence-based severities (regressions from 1.0.4)', () => {
  it('does not flag a nested nullable anyOf', () => {
    const tool = makeTool({
      type: 'object',
      properties: { limit: { anyOf: [{ type: 'integer' }, { type: 'null' }], default: null } },
      required: ['limit'],
    });
    expect(validJsonSchemaSubset.check(tool, ctx)).toEqual([]);
  });

  it('does not flag nested anyOf of objects', () => {
    const tool = makeTool({
      type: 'object',
      properties: {
        target: { anyOf: [
          { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
          { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] },
        ] },
      },
    });
    expect(validJsonSchemaSubset.check(tool, ctx)).toEqual([]);
  });

  it.each(['anyOf', 'oneOf', 'allOf'])('keeps root-level %s as an error for claude and openai', (keyword) => {
    const tool = makeTool({ type: 'object', [keyword]: [{ required: ['a'] }, { required: ['b'] }] });
    const diagnostics = validJsonSchemaSubset.check(tool, ctx);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('error');
    expect(diagnostics[0].clients).toEqual(['claude', 'openai']);
    expect(diagnostics[0].message).toContain('top level');
  });

  it('downgrades nested oneOf, not, if/then/else, and external $ref to warnings', () => {
    const tool = makeTool({
      type: 'object',
      properties: {
        a: { oneOf: [{ type: 'string' }, { type: 'number' }] },
        b: { type: 'string', not: { const: '' } },
        c: { $ref: 'https://example.com/x.json' },
      },
      if: { properties: { a: { const: 'x' } } },
      then: { required: ['b'] },
    });
    const diagnostics = validJsonSchemaSubset.check(tool, ctx);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics.every((d) => d.severity === 'warning')).toBe(true);
  });

  it('warns about keywords removed in 2019-09', () => {
    const tool = makeTool({ type: 'object', dependencies: { a: ['b'] } });
    const [d] = validJsonSchemaSubset.check(tool, ctx);
    expect(d.severity).toBe('warning');
    expect(d.message).toContain('2019-09');
  });
});
