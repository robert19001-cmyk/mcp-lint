// Sources (read 2026-11-30):
// - https://developers.openai.com/api/docs/guides/structured-outputs (strict subset, integer supported)
// - https://openai.github.io/openai-agents-python/ref/agent/ (convert_schemas_to_strict defaults to False)
import type { Rule, MCPTool, RuleContext, ClientId, JSONSchema } from '../../core/rule.js';
import type { Diagnostic } from '../../core/diagnostic.js';
import { walkSchema } from '../../utils/schema-walker.js';

/** The seven JSON Schema type names. OpenAI strict mode accepts all of them. */
const JSON_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const ALL_CLIENTS: ClientId[] = ['claude', 'cursor', 'gemini', 'vscode', 'windsurf', 'cline', 'openai', 'continue'];

function isObjectSchema(schema: JSONSchema): boolean {
  if (schema.type === 'object') return true;
  if (Array.isArray(schema.type) && schema.type.includes('object')) return true;
  return schema.type === undefined && schema.properties !== undefined;
}

export const openaiNoAdditionalProperties: Rule = {
  id: 'openai/no-additional-properties',
  severity: 'warning',
  description: 'OpenAI strict mode requires `additionalProperties: false` on every object schema, nested ones included.',
  fixClass: 'review',
  clients: ['openai'],
  docs: {
    why: 'OpenAI Structured Outputs strict mode rejects a schema unless every object sets `additionalProperties: false`. Strict mode is opt-in: the Python Agents SDK leaves `convert_schemas_to_strict` off by default, so this is a warning, not an error.',
    badExample: { type: 'object', properties: { address: { type: 'object', properties: { city: { type: 'string' } } } }, additionalProperties: false },
    goodExample: { type: 'object', properties: { address: { type: 'object', properties: { city: { type: 'string' } }, additionalProperties: false } }, additionalProperties: false },
    fixNote: 'Add `"additionalProperties": false` to each object schema. Review first: it also stops the server from accepting extra keys.',
  },

  check(tool: MCPTool, _context: RuleContext): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    walkSchema(tool.inputSchema, (schema, path) => {
      if (!isObjectSchema(schema) || schema.additionalProperties === false) return;
      const diagnosticPath = path ? `inputSchema.${path}` : 'inputSchema';
      const where = path ? `object at "${diagnosticPath}"` : 'inputSchema';
      diagnostics.push({
        ruleId: 'openai/no-additional-properties',
        severity: 'warning',
        message: `Tool "${tool.name}": ${where} is missing \`additionalProperties: false\`. OpenAI strict mode rejects it; non-strict calls accept it.`,
        toolName: tool.name,
        path: diagnosticPath,
        clients: ['openai'],
        fix: {
          class: 'review',
          description: `Add \`additionalProperties: false\` to ${where}`,
          apply: (s) => ({ ...s, additionalProperties: false }),
        },
      });
    });
    return diagnostics;
  },
};

export const openaiStrictTypes: Rule = {
  id: 'openai/strict-types',
  severity: 'error',
  description: '`type` must be one of the seven JSON Schema type names. `integer` is allowed.',
  clients: ALL_CLIENTS,
  docs: {
    why: 'JSON Schema defines string, number, integer, boolean, object, array and null. Any other name, such as `int` or `float`, is invalid for every client, and OpenAI strict mode rejects it. Versions up to 1.0.4 also flagged `integer`; OpenAI strict mode supports it.',
    badExample: { properties: { count: { type: 'int' } } },
    goodExample: { properties: { count: { type: 'integer' } } },
  },

  check(tool: MCPTool, _context: RuleContext): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];

    walkSchema(tool.inputSchema, (schema, path) => {
      const types = typeof schema.type === 'string' ? [schema.type] : Array.isArray(schema.type) ? schema.type : [];
      for (const type of types) {
        if (typeof type === 'string' && JSON_SCHEMA_TYPES.has(type)) continue;
        const diagnosticPath = path ? `inputSchema.${path}` : 'inputSchema';
        diagnostics.push({
          ruleId: 'openai/strict-types',
          severity: 'error',
          message: `Schema at "${diagnosticPath}" uses type ${JSON.stringify(type)}, which is not a JSON Schema type. Use one of: ${[...JSON_SCHEMA_TYPES].join(', ')}.`,
          toolName: tool.name,
          path: diagnosticPath,
          clients: ALL_CLIENTS,
        });
      }
    });

    return diagnostics;
  },
};
