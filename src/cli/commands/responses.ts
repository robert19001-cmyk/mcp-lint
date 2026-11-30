import type { Command } from 'commander';
import { readFile } from 'node:fs/promises';
import { parse as parseYaml } from 'yaml';
import { loadFile } from '../../loaders/file-loader.js';
import { parseResponsesFile, validateResponses } from '../../responses/validate.js';
import { formatTerminal } from '../formatters/terminal.js';
import { formatJson } from '../formatters/json.js';
import { formatMarkdown } from '../formatters/markdown.js';
import type { MCPTool } from '../../core/rule.js';

export function registerResponsesCommand(program: Command): void {
  program
    .command('responses <file>')
    .description('Check recorded tools/call results against the MCP spec and each tool outputSchema. Calls nothing.')
    .option('--tools <file>', 'Tools file with outputSchema, if the responses file has no "tools"')
    .option('--format <format>', 'Output format: terminal|json|markdown', 'terminal')
    .option('--no-color', 'Disable terminal colors')
    .action(async (file: string, options: { tools?: string; format: string; color: boolean }) => {
      try {
        const raw = await readFile(file, 'utf8');
        const data = /\.ya?ml$/i.test(file) ? parseYaml(raw) : JSON.parse(raw);
        const parsed = parseResponsesFile(data);
        const tools: MCPTool[] = options.tools ? await loadFile(options.tools) : parsed.tools ?? [];
        const diagnostics = validateResponses(parsed.responses, tools);
        const output = options.format === 'json'
          ? formatJson(diagnostics)
          : options.format === 'markdown'
            ? formatMarkdown(diagnostics)
            : formatTerminal(diagnostics, !options.color, file);
        process.stdout.write(output.endsWith('\n') ? output : output + '\n');
        process.exit(diagnostics.some((d) => d.severity === 'error') ? 1 : 0);
      } catch (err) {
        process.stderr.write(`Error: ${(err as Error).message}\n`);
        process.exit(2);
      }
    });
}
