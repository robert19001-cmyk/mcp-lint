import type { Severity } from './severity.js';
export type { Severity } from './severity.js';
import type { Diagnostic, FixClass } from './diagnostic.js';
import type { RuleEvidence } from '../rules/evidence.js';

export type ClientId =
  | 'claude' | 'cursor' | 'gemini' | 'vscode'
  | 'windsurf' | 'cline' | 'openai' | 'continue';

export interface JSONSchema {
  type?: string | string[];
  title?: string;
  properties?: Record<string, JSONSchema>;
  required?: string[] | boolean;
  items?: JSONSchema | JSONSchema[];
  enum?: unknown[];
  $ref?: string;
  $defs?: Record<string, JSONSchema>;
  definitions?: Record<string, JSONSchema>;
  if?: JSONSchema;
  then?: JSONSchema;
  else?: JSONSchema;
  oneOf?: JSONSchema[];
  anyOf?: JSONSchema[];
  allOf?: JSONSchema[];
  not?: JSONSchema;
  patternProperties?: Record<string, JSONSchema>;
  additionalItems?: JSONSchema | boolean;
  additionalProperties?: JSONSchema | boolean;
  dependencies?: Record<string, JSONSchema | string[]>;
  $dynamicRef?: string;
  contentEncoding?: string;
  format?: string;
  default?: unknown;
  description?: string;
  [key: string]: unknown;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface MCPTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: JSONSchema;
  outputSchema?: JSONSchema;
  annotations?: ToolAnnotations;
}

export interface Config {
  extends?: string;
  plugins?: string[];
  rules?: Record<string, Severity | 'off'>;
  clients?: ClientId[];
  ignore?: string[];
  maxDepth?: number;
}

export interface RuleContext {
  config: Config;
}

export interface RuleDocs {
  why: string;
  badExample: object;
  goodExample: object;
  fixNote?: string;
}

export interface Rule {
  id: string;
  severity: Severity;
  description: string;
  url?: string;
  /** What `mcp-lint fix` does. `safe` is written. `review` is listed only. `manual` is a note. */
  fixClass?: FixClass;
  clients: ClientId[];
  docs?: RuleDocs;
  /** Where the rule comes from and how sure we are. mcp-lint metadata, not part of the MCP standard. */
  evidence?: RuleEvidence;
  check: (tool: MCPTool, context: RuleContext) => Diagnostic[];
}
