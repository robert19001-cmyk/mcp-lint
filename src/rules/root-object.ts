import type { Rule, MCPTool, RuleContext, ClientId } from '../core/rule.js';
import type { Diagnostic } from '../core/diagnostic.js';

const CLIENTS: ClientId[] = ['claude', 'cursor', 'gemini', 'vscode', 'windsurf', 'cline', 'openai', 'continue'];

/**
 * MCP schema.ts types Tool.inputSchema with `type: "object"` at the root.
 * outputSchema had the same restriction through 2025-11-25. Spec 2026-07-28 allows
 * any JSON Schema there, so an output finding is a warning.
 */
export const rootObject: Rule = {
  id: 'schema/root-object',
  severity: 'error',
  description: 'inputSchema must have `type: "object"` at the root.',
  fixClass: 'review',
  clients: CLIENTS,
  docs: {
    why: 'The MCP schema declares Tool.inputSchema as an object schema with `type: "object"`. Tool arguments are a JSON object, so a root of another type, or no root type, is outside the protocol. outputSchema follows the same rule up to spec 2025-11-25; 2026-07-28 allows any schema there.',
    badExample: { name: 'echo', inputSchema: { properties: { text: { type: 'string' } } } },
    goodExample: { name: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
    fixNote: 'Set `"type": "object"` on the root. A tool with no arguments uses `{ "type": "object", "additionalProperties": false }`.',
  },

  check(tool: MCPTool, _context: RuleContext): Diagnostic[] {
    const schema = tool.inputSchema;
    const isOutput = tool.outputSchema !== undefined && schema === tool.outputSchema;
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
      return [finding(tool, isOutput, 'is not a schema object')];
    }
    if (schema.type === 'object') return [];
    const found = schema.type === undefined ? 'has no root `type`' : `has root type ${JSON.stringify(schema.type)}`;
    const fixable = schema.type === undefined && !isOutput;
    return [finding(tool, isOutput, found, fixable)];
  },
};

function finding(tool: MCPTool, isOutput: boolean, found: string, fixable = false): Diagnostic {
  const message = isOutput
    ? `Tool "${tool.name}" inputSchema ${found}. MCP 2025-11-25 and earlier require \`type: "object"\` here; 2026-07-28 allows any schema.`
    : `Tool "${tool.name}" inputSchema ${found}. The MCP spec requires \`type: "object"\` at the root.`;
  return {
    ruleId: 'schema/root-object',
    severity: isOutput ? 'warning' : 'error',
    message,
    toolName: tool.name,
    path: 'inputSchema',
    clients: CLIENTS,
    ...(fixable
      ? { fix: { class: 'review' as const, description: 'Add `"type": "object"` to the root', apply: (s: Record<string, unknown>) => ({ type: 'object', ...s }) } }
      : {}),
  };
}
