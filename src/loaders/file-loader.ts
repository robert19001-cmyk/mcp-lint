import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { MCPTool } from '../core/rule.js';

export async function loadFile(filePath: string): Promise<MCPTool[]> {
  let content: string;
  try {
    content = await readFile(filePath, 'utf-8');
  } catch (err) {
    throw new Error(`Cannot read file "${filePath}": ${(err as NodeJS.ErrnoException).message}`);
  }

  const ext = extname(filePath).toLowerCase();
  let data: unknown;

  try {
    if (ext === '.yaml' || ext === '.yml') {
      data = parseYaml(content);
    } else {
      data = JSON.parse(content);
    }
  } catch (err) {
    throw new Error(`Failed to parse "${filePath}": ${(err as Error).message}`);
  }

  const tools = extractToolArray(data);
  if (!tools) {
    throw new Error(
      `Expected an array of MCP tools in "${filePath}", a { "tools": [...] } object, or a tools/list JSON-RPC response; got ${describe(data)}`,
    );
  }

  return tools as MCPTool[];
}

/**
 * Accepts the three shapes a tools file takes in practice:
 * a bare array, a `tools/list` result (`{ "tools": [...] }`), and a full
 * JSON-RPC response (`{ "result": { "tools": [...] } }`).
 */
export function extractToolArray(data: unknown): unknown[] | null {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (Array.isArray(record.tools)) return record.tools;
  const result = record.result;
  if (result && typeof result === 'object' && Array.isArray((result as Record<string, unknown>).tools)) {
    return (result as Record<string, unknown>).tools as unknown[];
  }
  return null;
}

function describe(data: unknown): string {
  if (data === null) return 'null';
  if (Array.isArray(data)) return 'array';
  if (typeof data === 'object') return 'an object without a "tools" array';
  return typeof data;
}
