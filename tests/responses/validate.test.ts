import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseResponsesFile, validateResponses } from '../../src/responses/validate.js';
import type { MCPTool } from '../../src/core/rule.js';

const weather: MCPTool = {
  name: 'get_weather',
  inputSchema: { type: 'object' },
  outputSchema: {
    type: 'object',
    properties: { temperature: { type: 'number' }, conditions: { type: 'string' } },
    required: ['temperature', 'conditions'],
    additionalProperties: false,
  },
};
const ok = { temperature: 21.5, conditions: 'sunny' };
const mirror = (v: unknown) => [{ type: 'text', text: JSON.stringify(v) }];
const rules = (r: Record<string, unknown>, tools: MCPTool[] = [weather], tool = 'get_weather') =>
  validateResponses([{ tool, result: r }], tools).map((d) => d.ruleId);

describe('validateResponses: spec checks', () => {
  it('accepts a conforming result with a text mirror', () => {
    expect(rules({ content: mirror(ok), structuredContent: ok })).toEqual([]);
  });

  it('flags structuredContent that breaks outputSchema, with the failing path', () => {
    const bad = { temperature: '21', conditions: 'sunny', extra: 1 };
    const d = validateResponses([{ tool: 'get_weather', result: { content: mirror(bad), structuredContent: bad } }], [weather]);
    const schema = d.filter((x) => x.ruleId === 'response/structured-content-schema');
    expect(schema.map((x) => x.path)).toEqual(expect.arrayContaining([
      'responses[0].result.structuredContent.temperature',
      'responses[0].result.structuredContent',
    ]));
    expect(schema.every((x) => x.severity === 'error')).toBe(true);
  });

  it('flags a missing required field (contract completeness)', () => {
    const partial = { temperature: 3 };
    expect(rules({ content: mirror(partial), structuredContent: partial })).toContain('response/structured-content-schema');
  });

  it('flags a successful result without structuredContent when outputSchema exists', () => {
    expect(rules({ content: [{ type: 'text', text: '21C' }] })).toContain('response/missing-structured-content');
  });

  it('does not require structuredContent on an error result', () => {
    expect(rules({ isError: true, content: [{ type: 'text', text: 'City not found. Call list_cities.' }] })).toEqual([]);
  });

  it('warns when structuredContent has no matching text mirror', () => {
    expect(rules({ content: [{ type: 'text', text: 'sunny' }], structuredContent: ok })).toEqual(['response/text-mirror']);
  });

  it('flags malformed content blocks', () => {
    const r = rules({ content: [{ type: 'text' }, { type: 'image', data: 'x' }, { type: 'video' }] }, []);
    expect(r.filter((x) => x === 'response/content-shape')).toHaveLength(3);
  });

  it('validates draft-07 output schemas too', () => {
    const tool: MCPTool = { ...weather, outputSchema: { $schema: 'http://json-schema.org/draft-07/schema#', type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } };
    expect(rules({ content: mirror({ n: 1.5 }), structuredContent: { n: 1.5 } }, [tool])).toContain('response/structured-content-schema');
    expect(rules({ content: mirror({ n: 1 }), structuredContent: { n: 1 } }, [tool])).toEqual([]);
  });

  it('reports an outputSchema it cannot compile instead of crashing', () => {
    const tool: MCPTool = { ...weather, outputSchema: { type: 'object', properties: { a: { $ref: 'https://example.com/a.json' } } } };
    expect(rules({ content: mirror({ a: 1 }), structuredContent: { a: 1 } }, [tool])).toEqual(['response/schema-unusable']);
  });
});

describe('validateResponses: status consistency (heuristic warnings)', () => {
  it('warns when error text is returned without isError', () => {
    const d = validateResponses([{ tool: 'x', result: { content: [{ type: 'text', text: 'Error: city not found' }] } }]);
    expect(d.map((x) => [x.ruleId, x.severity])).toEqual([['response/error-not-flagged', 'warning']]);
  });

  it('does not treat ordinary text as an error', () => {
    expect(validateResponses([{ tool: 'x', result: { content: [{ type: 'text', text: 'Found 0 errors in 3 files.' }] } }])).toEqual([]);
  });

  it('warns when structuredContent contradicts isError', () => {
    const fail = { success: false, reason: 'quota' };
    expect(rules({ content: mirror(fail), structuredContent: fail }, [])).toEqual(['response/status-conflict']);
    const fine = { status: 'ok' };
    expect(rules({ isError: true, content: mirror(fine), structuredContent: fine }, [])).toEqual(['response/status-conflict']);
  });

  it('warns on an empty result and on an unknown tool', () => {
    expect(rules({}, [weather], 'nope')).toEqual(['response/empty-result', 'response/unknown-tool']);
  });
});

describe('responses example file', () => {
  it('parses and yields the documented findings', () => {
    const data = JSON.parse(readFileSync(resolve(__dirname, '../../examples/responses/responses.json'), 'utf8'));
    const file = parseResponsesFile(data);
    const d = validateResponses(file.responses, file.tools);
    expect(new Set(d.map((x) => x.ruleId))).toEqual(new Set([
      'response/structured-content-schema',
      'response/error-not-flagged',
      'response/missing-structured-content',
    ]));
  });

  it('rejects a file without responses', () => {
    expect(() => parseResponsesFile({ tools: [] })).toThrow('Responses file must be');
  });
});
