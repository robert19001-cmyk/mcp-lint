/**
 * Evidence behind each built-in rule.
 *
 * `category` separates four kinds of claim:
 * - `spec`: the MCP specification or JSON Schema 2020-12 (the MCP default dialect) says so.
 * - `client`: a primary source from the client vendor documents the limit.
 * - `heuristic`: a quality judgement. Useful, not a protocol requirement.
 * - `unverified`: a client claim with no primary source found on `verifiedAt`.
 *
 * Policy, enforced by tests/rules/evidence.test.ts: a rule may default to
 * `error` only when its category is `spec` or `client` and confidence is not `low`.
 * These records are mcp-lint metadata. They are not part of the MCP standard.
 */

export type EvidenceCategory = 'spec' | 'client' | 'heuristic' | 'unverified';
export type EvidenceConfidence = 'high' | 'medium' | 'low';

export interface RuleEvidence {
  category: EvidenceCategory;
  /** Primary source URLs, or a short note when there is none. */
  sources: string[];
  /** MCP spec revision the claim was checked against, when it is a spec claim. */
  specVersion?: string;
  /** Client or API surface and version, when known. */
  client?: string;
  /** ISO date the sources were last read. */
  verifiedAt: string;
  confidence: EvidenceConfidence;
  /** One sentence: what the source actually says, or why it is unverified. */
  basis: string;
  /** Smallest tool (or schema) that triggers the rule. */
  repro: object;
}

const VERIFIED_AT = '2026-11-30';
const SPEC_2025 = 'https://modelcontextprotocol.io/specification/2025-11-25/server/tools';
const SPEC_2026 = 'https://modelcontextprotocol.io/specification/2026-07-28/server/tools';
const SCHEMA_TS = 'https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/schema/2025-11-25/schema.ts';
const JSON_SCHEMA_2020 = 'https://json-schema.org/draft/2020-12/json-schema-validation';
const OPENAI_SO = 'https://developers.openai.com/api/docs/guides/structured-outputs';
const OPENAI_AGENTS = 'https://openai.github.io/openai-agents-python/ref/agent/';
const ANTHROPIC_TOOLS = 'https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools';
const ANTHROPIC_STRICT = 'https://platform.claude.com/docs/en/build-with-claude/structured-outputs';
const GEMINI_FC = 'https://aistudio.google.com/docs/function-calling';
const SPEC = '2025-11-25, 2026-07-28';

const obj = (inputSchema: object, extra: object = {}) => ({ name: 'example', description: 'Example.', ...extra, inputSchema });

export const RULE_EVIDENCE: Record<string, RuleEvidence> = {
  'no-required-false': {
    category: 'spec', sources: [JSON_SCHEMA_2020, SPEC_2025], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'JSON Schema 2020-12 defines `required` as an array of strings on the parent object. A boolean on a property is not that keyword.',
    repro: obj({ type: 'object', properties: { q: { type: 'string', required: false } } }),
  },
  'no-content-encoding': {
    category: 'unverified', sources: [JSON_SCHEMA_2020], verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: '`contentEncoding` is a valid JSON Schema 2020-12 annotation. No primary source shows an MCP client rejecting it. Kept as a warning: models rarely produce encoded strings correctly.',
    repro: obj({ type: 'object', properties: { file: { type: 'string', contentEncoding: 'base64' } } }),
  },
  'description-exists': {
    category: 'heuristic', sources: [SPEC_2025], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'The spec makes `description` optional. A model chooses tools from the description, so a missing one is a quality gap, not a protocol error.',
    repro: { name: 'example', inputSchema: { type: 'object' } },
  },
  'no-empty-enum': {
    category: 'spec', sources: [JSON_SCHEMA_2020], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'JSON Schema 2020-12: the `enum` array SHOULD have at least one element. An empty enum admits no value, so the argument can never validate.',
    repro: obj({ type: 'object', properties: { mode: { type: 'string', enum: [] } } }),
  },
  'max-depth': {
    category: 'heuristic', sources: [OPENAI_SO], verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'OpenAI strict mode documents a 10-level nesting limit. Other clients publish no number. The configured depth is a readability heuristic.',
    repro: obj({ type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'object', properties: { c: { type: 'object', properties: { d: { type: 'object', properties: { e: { type: 'object', properties: { f: { type: 'string' } } } } } } } } } } } } }),
  },
  'no-recursive-refs': {
    category: 'client', sources: [ANTHROPIC_STRICT, SPEC_2026], client: 'Anthropic strict tool use', verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'Recursive $ref is valid JSON Schema. Anthropic strict tool use documents recursion as unsupported. Plain tool use does not, so the rule is a warning.',
    repro: obj({ type: 'object', $defs: { node: { type: 'object', properties: { child: { $ref: '#/$defs/node' } } } }, properties: { root: { $ref: '#/$defs/node' } } }),
  },
  'valid-json-schema-subset': {
    category: 'client', sources: ['https://github.com/anthropics/claude-code/issues/4886', OPENAI_SO, ANTHROPIC_STRICT, SPEC_2026], client: 'Anthropic Messages API (via Claude Code); OpenAI strict mode; Anthropic strict tool use', verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'The Anthropic API returns HTTP 400 "input_schema does not support oneOf, allOf, or anyOf at the top level" (reported repeatedly, 2025-07 to 2025-12), and OpenAI strict forbids a root anyOf: an error. Nested anyOf is supported by OpenAI strict, Anthropic and Gemini and is not flagged. `not`, `if/then/else`, nested `oneOf`/`allOf` and pre-2019 keywords are unsupported only in opt-in strict modes: a warning.',
    repro: obj({ type: 'object', anyOf: [{ required: ['a'] }, { required: ['b'] }], properties: { a: { type: 'string' }, b: { type: 'string' } } }),
  },
  'no-unsupported-formats': {
    category: 'unverified', sources: ['No primary source lists these formats as rejected by an MCP client.'], verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'The formats are valid JSON Schema 2020-12. Some strict-mode converters drop unknown formats. Kept as a warning.',
    repro: obj({ type: 'object', properties: { p: { type: 'string', format: 'json-pointer' } } }),
  },
  'claude/no-type-array': {
    category: 'unverified', sources: [ANTHROPIC_TOOLS, ANTHROPIC_STRICT], client: 'Anthropic Messages API', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'Anthropic docs do not mention `type` arrays. Their examples use anyOf with null. No failure is documented.',
    repro: obj({ type: 'object', properties: { q: { type: ['string', 'null'] } } }),
  },
  'continue/no-default-values': {
    category: 'unverified', sources: ['No primary Continue.dev source found.'], client: 'Continue', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'Claimed from observed behavior in 2025. No primary source. JSON Schema `default` is an annotation for every client.',
    repro: obj({ type: 'object', properties: { limit: { type: 'number', default: 10 } } }),
  },
  'cursor/no-default-without-type': {
    category: 'unverified', sources: ['https://cursor.com/docs/context/mcp'], client: 'Cursor', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'Cursor docs list no schema restriction. Claimed from observed behavior in 2024. Not raised when anyOf, oneOf, allOf, $ref, enum or const already constrain the value.',
    repro: obj({ type: 'object', properties: { limit: { default: 10 } } }),
  },
  'cursor/no-missing-title': {
    category: 'heuristic', sources: [SPEC_2025], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'The spec makes `title` optional. A title improves display. No source says Cursor requires one.',
    repro: obj({ type: 'object', properties: { query_text: { type: 'string' } } }),
  },
  'gemini/no-optional-without-default': {
    category: 'unverified', sources: [GEMINI_FC], client: 'Gemini API', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'Gemini docs say `default` is ignored for validation. No source says optional parameters need it.',
    repro: obj({ type: 'object', properties: { limit: { type: 'number' } } }),
  },
  'gemini/no-nested-objects': {
    category: 'unverified', sources: [GEMINI_FC], client: 'Gemini API', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'Gemini docs mention nesting limits that return HTTP 400 but publish no number. The limit of 2 is not from a source.',
    repro: obj({ type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'object', properties: { c: { type: 'object', properties: {} } } } } } } }),
  },
  'vscode/max-params': {
    category: 'unverified', sources: ['https://code.visualstudio.com/docs/agents/run/tools'], client: 'VS Code', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'VS Code documents 128 tools per request. It documents no per-tool parameter limit.',
    repro: obj({ type: 'object', properties: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`p${i}`, { type: 'string' }])) }),
  },
  'windsurf/no-union-types': {
    category: 'unverified', sources: ['https://docs.windsurf.com/windsurf/cascade/mcp'], client: 'Windsurf', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'No Windsurf source documents an anyOf limit.',
    repro: obj({ type: 'object', properties: { v: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] } } }),
  },
  'cline/description-max-length': {
    category: 'unverified', sources: ['No primary Cline source found.'], client: 'Cline', verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'The 200-character limit has no primary source.',
    repro: { name: 'example', description: 'x'.repeat(201), inputSchema: { type: 'object' } },
  },
  'openai/no-additional-properties': {
    category: 'client', sources: [OPENAI_SO, OPENAI_AGENTS], client: 'OpenAI Structured Outputs strict mode; Agents SDK convert_schemas_to_strict', verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'Strict mode requires `additionalProperties: false` on every object, nested ones included. Strict conversion of MCP tools is off by default in the Python Agents SDK, so this is a warning.',
    repro: obj({ type: 'object', properties: { address: { type: 'object', properties: { city: { type: 'string' } } } }, additionalProperties: false }),
  },
  'openai/strict-types': {
    category: 'spec', sources: [JSON_SCHEMA_2020, OPENAI_SO], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'JSON Schema defines seven type names: string, number, integer, boolean, object, array, null. OpenAI strict mode supports all seven. Any other name is invalid everywhere.',
    repro: obj({ type: 'object', properties: { count: { type: 'int' } } }),
  },
  'agent/no-unreachable-instruction': {
    category: 'heuristic', sources: ['mcp-lint recovery model (src/recover).'], verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'An agent limited to MCP tools cannot run a terminal command or edit a config file. Whether a given agent can is environment-specific.',
    repro: { name: 'example', description: 'If this fails, run npm login in your terminal.', inputSchema: { type: 'object' } },
  },
  'annotations/destructive-unmarked': {
    category: 'heuristic', sources: [SCHEMA_TS], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'The spec default for destructiveHint is true when readOnlyHint is false, so a missing hint is already treated as destructive. The name match is a heuristic.',
    repro: { name: 'delete_file', description: 'Delete a file.', annotations: { destructiveHint: false }, inputSchema: { type: 'object' } },
  },
  'annotations/readonly-conflict': {
    category: 'heuristic', sources: [SCHEMA_TS], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'medium',
    basis: 'readOnlyHint is a hint the client MUST treat as untrusted. A destructive-looking name is a heuristic signal, not proof of a write.',
    repro: { name: 'delete_file', annotations: { readOnlyHint: true }, inputSchema: { type: 'object' } },
  },
  'tool-name/client-safe': {
    category: 'spec', sources: [SPEC_2025, SPEC_2026, ANTHROPIC_TOOLS, OPENAI_SO], specVersion: SPEC, client: 'Anthropic API ^[a-zA-Z0-9_-]{1,128}$; OpenAI 64 characters', verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'The spec says names SHOULD be 1-128 characters of A-Z a-z 0-9 _ - . and Anthropic rejects anything else, so that is an error. A dot or 65-128 characters is valid MCP but rejected by the Anthropic or OpenAI API if a host passes it unchanged, so that is a warning.',
    repro: { name: 'search files', inputSchema: { type: 'object' } },
  },
  'tool-name/duplicate': {
    category: 'spec', sources: [SPEC_2025], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'The spec says tool names SHOULD be unique within a server. tools/call addresses a tool by name, so a second entry is unreachable.',
    repro: [{ name: 'search', inputSchema: { type: 'object' } }, { name: 'search', inputSchema: { type: 'object' } }],
  },
  'tool-name/server-collision': {
    category: 'unverified', sources: ['Host-specific. Some hosts prefix tool names with the server name.'], verifiedAt: VERIFIED_AT, confidence: 'low',
    basis: 'The spec scopes names to one server. Whether a host collides two servers depends on the host, so this is a warning.',
    repro: { servers: { a: ['search'], b: ['search'] } },
  },
  'schema/object-keywords': {
    category: 'spec', sources: ['https://json-schema.org/draft/2020-12/json-schema-core#section-10.3.2.1', 'https://json-schema.org/draft/2020-12/json-schema-validation#section-6.5.3'],
    specVersion: SPEC, verifiedAt: '2026-12-23', confidence: 'high',
    basis: 'properties maps names to schemas. required is an array of unique strings.',
    repro: { name: 'example', inputSchema: { type: 'object', properties: [] } },
  },
  'schema/root-object': {
    category: 'spec', sources: [SCHEMA_TS, SPEC_2026], specVersion: SPEC, verifiedAt: VERIFIED_AT, confidence: 'high',
    basis: 'schema.ts types Tool.inputSchema with `type: "object"` at the root. outputSchema had the same restriction until 2026-07-28, which allows any JSON Schema, so an output finding is a warning.',
    repro: { name: 'example', inputSchema: { type: 'string' } },
  },
};

const CATALOG_SOURCE = 'https://modelcontextprotocol.io/specification/2025-11-25/server/resources';
const PROMPTS_SOURCE = 'https://modelcontextprotocol.io/specification/2025-11-25/server/prompts';
for (const [id, source, severe] of [
  ['resource/uri', CATALOG_SOURCE, true],
  ['resource/name', CATALOG_SOURCE, true],
  ['resource/description', CATALOG_SOURCE, false],
  ['prompt/name', PROMPTS_SOURCE, true],
  ['prompt/description', PROMPTS_SOURCE, false],
  ['prompt/argument-name', PROMPTS_SOURCE, true],
  ['prompt/argument-description', PROMPTS_SOURCE, false],
] as const) {
  RULE_EVIDENCE[id] = {
    category: severe ? 'spec' : 'heuristic',
    sources: [source],
    specVersion: SPEC,
    verifiedAt: VERIFIED_AT,
    confidence: severe ? 'high' : 'medium',
    basis: severe
      ? 'The spec requires this field and the client addresses the item by it, so an empty or repeated value cannot be read.'
      : 'The spec makes description optional. A missing one is a quality gap.',
    repro: { id },
  };
}

export function ruleEvidence(id: string): RuleEvidence | undefined {
  return RULE_EVIDENCE[id];
}
