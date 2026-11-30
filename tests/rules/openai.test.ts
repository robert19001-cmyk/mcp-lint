import { describe, it, expect } from 'vitest';
import { openaiNoAdditionalProperties, openaiStrictTypes } from '../../src/rules/client-specific/openai.js';
import type { MCPTool, RuleContext } from '../../src/core/rule.js';

const ctx: RuleContext = { config: {} };

function makeTool(inputSchema: MCPTool['inputSchema']): MCPTool {
  return { name: 'test-tool', description: 'Test tool', inputSchema };
}

describe('openai/no-additional-properties', () => {
  it('returns no diagnostics when additionalProperties is false', () => {
    const tool = makeTool({
      type: 'object',
      properties: { q: { type: 'string' } },
      additionalProperties: false,
    });
    expect(openaiNoAdditionalProperties.check(tool, ctx)).toHaveLength(0);
  });

  it('detects missing additionalProperties: false', () => {
    const tool = makeTool({ type: 'object', properties: { q: { type: 'string' } } });
    const diagnostics = openaiNoAdditionalProperties.check(tool, ctx);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].ruleId).toBe('openai/no-additional-properties');
    // Changed in 1.1: strict mode is opt-in (Agents SDK convert_schemas_to_strict=False), so a warning.
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].clients).toEqual(['openai']);
    expect(diagnostics[0].fix).toBeDefined();
  });

  it('auto-fix adds additionalProperties: false', () => {
    const tool = makeTool({ type: 'object' });
    const diag = openaiNoAdditionalProperties.check(tool, ctx)[0];
    const fixed = diag.fix!.apply({ type: 'object' });
    expect(fixed.additionalProperties).toBe(false);
  });
});

describe('openai/strict-types', () => {
  it('returns no diagnostics for allowed types', () => {
    const tool = makeTool({
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string' },
        count: { type: 'number' },
        active: { type: 'boolean' },
      },
    });
    expect(openaiStrictTypes.check(tool, ctx)).toHaveLength(0);
  });

  // Changed in 1.1: OpenAI Structured Outputs documents `integer` as supported.
  // 1.0.4 flagged it. The rule now flags only names that are not JSON Schema types.
  it('accepts integer (regression: 1.0.4 flagged it)', () => {
    const tool = makeTool({ type: 'object', properties: { count: { type: 'integer' } } });
    expect(openaiStrictTypes.check(tool, ctx)).toHaveLength(0);
  });

  it('detects a type name that is not a JSON Schema type', () => {
    const tool = makeTool({
      type: 'object',
      properties: { count: { type: 'int' }, both: { type: ['string', 'float'] } },
    });
    const diagnostics = openaiStrictTypes.check(tool, ctx);
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0].ruleId).toBe('openai/strict-types');
    expect(diagnostics[0].severity).toBe('error');
  });

  it('returns no diagnostics when no properties', () => {
    const tool = makeTool({ type: 'object' });
    expect(openaiStrictTypes.check(tool, ctx)).toHaveLength(0);
  });
});

describe('openai/no-additional-properties nested objects (regression: 1.0.4 checked only the root)', () => {
  it('flags a nested object without additionalProperties: false', () => {
    const tool = makeTool({
      type: 'object',
      additionalProperties: false,
      properties: { address: { type: 'object', properties: { city: { type: 'string' } } } },
    });
    const diagnostics = openaiNoAdditionalProperties.check(tool, ctx);
    expect(diagnostics.map((d) => d.path)).toEqual(['inputSchema.properties.address']);
  });

  it('flags objects inside arrays and anyOf', () => {
    const tool = makeTool({
      type: 'object',
      additionalProperties: false,
      properties: {
        rows: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' } } } },
        target: { anyOf: [{ type: 'object', properties: {}, additionalProperties: false }, { type: 'null' }] },
      },
    });
    const diagnostics = openaiNoAdditionalProperties.check(tool, ctx);
    expect(diagnostics.map((d) => d.path)).toEqual(['inputSchema.properties.rows.items']);
  });

  it('is clean when every object closes its properties', () => {
    const tool = makeTool({
      type: 'object',
      additionalProperties: false,
      properties: { address: { type: 'object', properties: { city: { type: 'string' } }, additionalProperties: false } },
    });
    expect(openaiNoAdditionalProperties.check(tool, ctx)).toHaveLength(0);
  });
});
