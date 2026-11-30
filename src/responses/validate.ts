/**
 * Checks recorded MCP tools/call results against the protocol and the tool's own contract.
 *
 * Spec findings cite MCP 2025-11-25 and 2026-07-28 (server/tools):
 * - A tool with outputSchema MUST return structuredContent that conforms to it.
 * - A tool that returns structuredContent SHOULD also return the serialized JSON in a TextContent block.
 * Heuristic findings (status conflicts, errors not flagged) are warnings.
 * Output is the same Diagnostic shape `check` prints, so every formatter works.
 */
import { createRequire } from 'node:module';
import type { Diagnostic } from '../core/diagnostic.js';
import type { ClientId, JSONSchema, MCPTool } from '../core/rule.js';

const require = createRequire(import.meta.url);

interface AjvError { instancePath: string; message?: string; keyword: string; params?: Record<string, unknown> }
interface AjvValidate { (data: unknown): boolean; errors?: AjvError[] | null }
interface AjvInstance { compile(schema: object): AjvValidate }
type AjvCtor = new (options: Record<string, unknown>) => AjvInstance;

const ALL_CLIENTS: ClientId[] = ['claude', 'cursor', 'gemini', 'vscode', 'windsurf', 'cline', 'openai', 'continue'];

export interface ContentBlock {
  type?: unknown;
  text?: unknown;
  data?: unknown;
  mimeType?: unknown;
  uri?: unknown;
  name?: unknown;
  resource?: { uri?: unknown; text?: unknown; blob?: unknown } | unknown;
  [key: string]: unknown;
}

export interface RecordedResult {
  content?: unknown;
  structuredContent?: unknown;
  isError?: unknown;
  [key: string]: unknown;
}

export interface RecordedResponse {
  id?: string;
  tool: string;
  result: RecordedResult;
}

export interface ResponsesFile {
  tools?: MCPTool[];
  responses: RecordedResponse[];
}

export type ResponseRuleId =
  | 'response/content-shape'
  | 'response/missing-structured-content'
  | 'response/structured-content-schema'
  | 'response/structured-content-type'
  | 'response/text-mirror'
  | 'response/error-not-flagged'
  | 'response/status-conflict'
  | 'response/empty-result'
  | 'response/unknown-tool'
  | 'response/schema-unusable';

export const RESPONSE_RULES: Record<ResponseRuleId, { severity: 'error' | 'warning' | 'info'; category: 'spec' | 'heuristic'; description: string }> = {
  'response/content-shape': { severity: 'error', category: 'spec', description: '`content` must be an array of typed blocks: text needs `text`, image and audio need `data` and `mimeType`, resource_link needs `uri` and `name`, resource needs `resource.uri`.' },
  'response/missing-structured-content': { severity: 'error', category: 'spec', description: 'A tool that declares outputSchema MUST return structuredContent on success.' },
  'response/structured-content-schema': { severity: 'error', category: 'spec', description: 'structuredContent MUST conform to the tool outputSchema.' },
  'response/structured-content-type': { severity: 'warning', category: 'spec', description: 'structuredContent was an object through spec 2025-11-25. 2026-07-28 allows any JSON value.' },
  'response/text-mirror': { severity: 'warning', category: 'spec', description: 'A result with structuredContent SHOULD also carry the serialized JSON in a text block for older clients.' },
  'response/error-not-flagged': { severity: 'warning', category: 'heuristic', description: 'The text reads like an error but isError is not true, so the client treats it as success.' },
  'response/status-conflict': { severity: 'warning', category: 'heuristic', description: 'structuredContent reports a failure or success that contradicts isError.' },
  'response/empty-result': { severity: 'warning', category: 'heuristic', description: 'The result has no content and no structuredContent.' },
  'response/unknown-tool': { severity: 'warning', category: 'heuristic', description: 'The response names a tool that is not in the supplied tools list, so its contract cannot be checked.' },
  'response/schema-unusable': { severity: 'warning', category: 'heuristic', description: 'The outputSchema could not be compiled, so structuredContent was not checked.' },
};

const ERROR_TEXT = /^\s*(?:error\b|exception\b|traceback\b|failed\b|failure\b|fatal\b|\[error\]|(?:4\d\d|5\d\d)\s+[A-Z][a-z]+|(?:request|operation|call) failed\b)/i;
const FAILURE_KEYS: Array<[string, (v: unknown) => boolean]> = [
  ['success', (v) => v === false],
  ['ok', (v) => v === false],
  ['status', (v) => typeof v === 'string' && /^(?:error|failed|failure)$/i.test(v)],
];
const SUCCESS_KEYS: Array<[string, (v: unknown) => boolean]> = [
  ['success', (v) => v === true],
  ['ok', (v) => v === true],
  ['status', (v) => typeof v === 'string' && /^(?:ok|success|succeeded|completed)$/i.test(v)],
];

let ajv2020: AjvInstance | null = null;
let ajv07: AjvInstance | null = null;

function ajvFor(schema: JSONSchema): AjvInstance {
  const declared = typeof schema.$schema === 'string' ? schema.$schema : '';
  const options = { strict: false, allErrors: true, validateFormats: false, validateSchema: false };
  if (/draft-0[467]/.test(declared)) {
    if (!ajv07) {
      const Ajv = (require('ajv') as { default: AjvCtor }).default;
      ajv07 = new Ajv(options);
    }
    return ajv07;
  }
  if (!ajv2020) {
    const Ajv2020 = (require('ajv/dist/2020.js') as { default: AjvCtor }).default;
    ajv2020 = new Ajv2020(options);
  }
  return ajv2020;
}

const compiled = new WeakMap<object, AjvValidate | Error>();

function validatorFor(schema: JSONSchema): AjvValidate | Error {
  const cached = compiled.get(schema);
  if (cached) return cached;
  let result: AjvValidate | Error;
  try {
    const { $id: _id, ...rest } = schema as Record<string, unknown>;
    result = ajvFor(schema).compile(rest);
  } catch (error) {
    result = error as Error;
  }
  compiled.set(schema, result);
  return result;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => deepEqual(x, (b as unknown[])[i]));
  const ka = Object.keys(a as object), kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function textBlocks(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content
    .filter((b): b is ContentBlock => Boolean(b) && typeof b === 'object' && (b as ContentBlock).type === 'text' && typeof (b as ContentBlock).text === 'string')
    .map((b) => b.text as string);
}

function contentShape(content: unknown): string[] {
  if (content === undefined) return [];
  if (!Array.isArray(content)) return ['`content` is not an array'];
  const problems: string[] = [];
  content.forEach((block, i) => {
    if (!block || typeof block !== 'object') { problems.push(`content[${i}] is not an object`); return; }
    const b = block as ContentBlock;
    switch (b.type) {
      case 'text':
        if (typeof b.text !== 'string') problems.push(`content[${i}] (text) has no string \`text\``);
        break;
      case 'image':
      case 'audio':
        if (typeof b.data !== 'string' || typeof b.mimeType !== 'string') problems.push(`content[${i}] (${b.type}) needs string \`data\` and \`mimeType\``);
        break;
      case 'resource_link':
        if (typeof b.uri !== 'string' || typeof b.name !== 'string') problems.push(`content[${i}] (resource_link) needs string \`uri\` and \`name\``);
        break;
      case 'resource': {
        const r = b.resource as { uri?: unknown } | undefined;
        if (!r || typeof r !== 'object' || typeof r.uri !== 'string') problems.push(`content[${i}] (resource) needs \`resource.uri\``);
        break;
      }
      default:
        problems.push(`content[${i}] has unknown type ${JSON.stringify(b.type)}`);
    }
  });
  return problems;
}

function matchKey(value: unknown, keys: Array<[string, (v: unknown) => boolean]>): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  for (const [key, test] of keys) {
    if (key in (value as Record<string, unknown>) && test((value as Record<string, unknown>)[key])) {
      return `${key}: ${JSON.stringify((value as Record<string, unknown>)[key])}`;
    }
  }
  return null;
}

/** Validate recorded tools/call results. Tools are matched by name; without a tool, only protocol shape is checked. */
export function validateResponses(responses: RecordedResponse[], tools: MCPTool[] = []): Diagnostic[] {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const diagnostics: Diagnostic[] = [];

  responses.forEach((response, index) => {
    const label = response.id ?? `${response.tool}#${index + 1}`;
    const base = `responses[${index}]`;
    const push = (ruleId: ResponseRuleId, path: string, message: string) =>
      diagnostics.push({
        ruleId,
        severity: RESPONSE_RULES[ruleId].severity,
        message: `${label}: ${message}`,
        toolName: response.tool,
        path: `${base}.${path}`,
        clients: ALL_CLIENTS,
      });

    const result = response.result ?? {};
    const isError = result.isError === true;
    const hasStructured = result.structuredContent !== undefined;
    const tool = byName.get(response.tool);

    for (const problem of contentShape(result.content)) push('response/content-shape', 'result.content', `${problem}.`);

    const texts = textBlocks(result.content);
    const noContent = !Array.isArray(result.content) || result.content.length === 0;
    if (noContent && !hasStructured) {
      push('response/empty-result', 'result', isError
        ? 'isError is true but the result has no text. The agent cannot tell what failed.'
        : 'The result has no content and no structuredContent.');
    }

    if (tools.length > 0 && !tool) {
      push('response/unknown-tool', 'tool', `Tool "${response.tool}" is not in the tools list. Only protocol shape was checked.`);
    }

    if (hasStructured && (typeof result.structuredContent !== 'object' || result.structuredContent === null || Array.isArray(result.structuredContent))) {
      push('response/structured-content-type', 'result.structuredContent', 'structuredContent is not an object. Spec 2025-11-25 and earlier require an object; 2026-07-28 allows any JSON value.');
    }

    if (hasStructured && texts.length > 0 && !texts.some((t) => { try { return deepEqual(JSON.parse(t), result.structuredContent); } catch { return false; } })) {
      push('response/text-mirror', 'result.content', 'structuredContent is not mirrored as serialized JSON in a text block. Clients without structured output support see only the text.');
    } else if (hasStructured && texts.length === 0) {
      push('response/text-mirror', 'result.content', 'structuredContent has no text block beside it. Clients without structured output support see nothing.');
    }

    if (!isError && tool?.outputSchema) {
      if (!hasStructured) {
        push('response/missing-structured-content', 'result.structuredContent', `Tool "${response.tool}" declares outputSchema, but this successful result has no structuredContent.`);
      } else {
        const validate = validatorFor(tool.outputSchema);
        if (validate instanceof Error) {
          push('response/schema-unusable', 'result.structuredContent', `outputSchema could not be compiled (${validate.message.split('\n')[0]}). structuredContent was not checked.`);
        } else if (!validate(result.structuredContent)) {
          for (const error of (validate.errors ?? []).slice(0, 10)) {
            const at = error.instancePath ? error.instancePath.replace(/\//g, '.').replace(/^\./, '') : '';
            const detail = error.keyword === 'additionalProperties' && error.params?.additionalProperty
              ? `has property "${String(error.params.additionalProperty)}" that the schema does not allow`
              : error.message ?? error.keyword;
            push('response/structured-content-schema', `result.structuredContent${at ? '.' + at : ''}`, `structuredContent${at ? '.' + at : ''} ${detail} (outputSchema).`);
          }
        }
      }
    }

    if (!isError && texts.some((t) => ERROR_TEXT.test(t))) {
      const sample = texts.find((t) => ERROR_TEXT.test(t))!.trim().slice(0, 60);
      push('response/error-not-flagged', 'result.isError', `Text starts like an error ("${sample}") but isError is not true. The client and the agent treat it as success.`);
    }

    const failed = matchKey(result.structuredContent, FAILURE_KEYS);
    const succeeded = matchKey(result.structuredContent, SUCCESS_KEYS);
    if (!isError && failed) {
      push('response/status-conflict', 'result.isError', `structuredContent says ${failed}, but isError is not true.`);
    } else if (isError && succeeded) {
      push('response/status-conflict', 'result.isError', `isError is true, but structuredContent says ${succeeded}.`);
    }
  });

  return diagnostics;
}

export function parseResponsesFile(data: unknown): ResponsesFile {
  if (Array.isArray(data)) return { responses: data as RecordedResponse[] };
  if (!data || typeof data !== 'object' || !Array.isArray((data as ResponsesFile).responses)) {
    throw new Error('Responses file must be { "tools"?: [...], "responses": [{ "tool": "...", "result": { ... } }] } or an array of responses');
  }
  const file = data as ResponsesFile;
  file.responses.forEach((r, i) => {
    if (!r || typeof r.tool !== 'string' || !r.tool) throw new Error(`Response ${i + 1} is missing "tool"`);
    if (!r.result || typeof r.result !== 'object') throw new Error(`Response ${i + 1} is missing "result"`);
  });
  return file;
}
