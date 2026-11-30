import type { Rule, MCPTool, RuleContext, ClientId } from '../core/rule.js';
import type { Diagnostic } from '../core/diagnostic.js';
import { walkSchema } from '../utils/schema-walker.js';

const RULE_CLIENTS: ClientId[] = ['claude', 'cursor', 'gemini', 'vscode'];
const ROOT_COMPOSITION = ['oneOf', 'anyOf', 'allOf'] as const;

/** Unsupported in opt-in strict modes (OpenAI Structured Outputs, Anthropic strict tool use). */
const STRICT_ONLY: Record<string, string> = {
  not: '`not` is unsupported in OpenAI and Anthropic strict mode',
  if: '`if/then/else` is unsupported in OpenAI strict mode',
  then: '`if/then/else` is unsupported in OpenAI strict mode',
  else: '`if/then/else` is unsupported in OpenAI strict mode',
  oneOf: '`oneOf` is unsupported in Anthropic strict mode',
  allOf: '`allOf` is unsupported in OpenAI strict mode',
  patternProperties: '`patternProperties` is not in the OpenAI strict subset',
  $dynamicRef: '`$dynamicRef` is not resolved by tool-schema converters',
};

/** Keywords removed from JSON Schema in 2019-09. MCP defaults to 2020-12, so validators ignore them. */
const PRE_2019: Record<string, string> = {
  dependencies: 'use `dependentRequired` or `dependentSchemas`',
  additionalItems: 'use `items` with `prefixItems`',
};

export const validJsonSchemaSubset: Rule = {
  id: 'valid-json-schema-subset',
  severity: 'error',
  description: 'Root-level oneOf/anyOf/allOf is rejected by the Anthropic API. Other advanced keywords break only opt-in strict modes.',
  clients: RULE_CLIENTS,
  docs: {
    why: 'The Anthropic API answers HTTP 400 "input_schema does not support oneOf, allOf, or anyOf at the top level", which fails every tool in the request. Nested anyOf, such as a nullable field, is supported and is not flagged. `not`, `if/then/else`, nested `oneOf`/`allOf` and keywords removed in 2019-09 are warnings: they break only OpenAI or Anthropic strict mode, or are ignored under JSON Schema 2020-12.',
    badExample: { type: 'object', anyOf: [{ required: ['id'] }, { required: ['email'] }], properties: { id: { type: 'string' }, email: { type: 'string' } } },
    goodExample: { type: 'object', properties: { id: { type: 'string', description: 'Give id or email.' }, email: { type: 'string' } } },
    fixNote: 'Move root alternatives into property descriptions or split the tool. Nested anyOf can stay.',
  },

  check(tool: MCPTool, _context: RuleContext): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    const push = (severity: 'error' | 'warning', path: string, message: string, clients: ClientId[]) =>
      diagnostics.push({ ruleId: 'valid-json-schema-subset', severity, message, toolName: tool.name, path, clients });

    walkSchema(tool.inputSchema, (schema, path) => {
      const diagnosticPath = path ? `inputSchema.${path}` : 'inputSchema';
      const isRoot = path === '';

      for (const keyword of ROOT_COMPOSITION) {
        if (isRoot && keyword in schema) {
          push('error', diagnosticPath,
            `Keyword "${keyword}" at the root of "${diagnosticPath}". The Anthropic API rejects oneOf, allOf, or anyOf at the top level of input_schema, and OpenAI strict mode rejects a root anyOf.`,
            ['claude', 'openai']);
        }
      }

      for (const [keyword, reason] of Object.entries(STRICT_ONLY)) {
        if (isRoot && (keyword === 'oneOf' || keyword === 'allOf')) continue;
        if (keyword in schema) {
          push('warning', diagnosticPath,
            `Keyword "${keyword}" at "${diagnosticPath}": ${reason}. Plain (non-strict) tool use accepts it.`,
            RULE_CLIENTS);
        }
      }

      for (const [keyword, replacement] of Object.entries(PRE_2019)) {
        if (keyword in schema) {
          push('warning', diagnosticPath,
            `Keyword "${keyword}" at "${diagnosticPath}" was removed in JSON Schema 2019-09. MCP defaults to 2020-12, where it is ignored; ${replacement}.`,
            RULE_CLIENTS);
        }
      }

      if (typeof schema.$ref === 'string' && !schema.$ref.startsWith('#')) {
        push('warning', diagnosticPath,
          `External $ref "${schema.$ref}" at "${diagnosticPath}". The MCP spec tells clients not to fetch remote references, so the reference stays unresolved.`,
          RULE_CLIENTS);
      }
    });

    return diagnostics;
  },
};
