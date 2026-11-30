import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { LintEngine } from '../../src/core/engine.ts';
import type { MCPTool } from '../../src/core/rule.ts';
import { scoreRecovery } from '../../src/recover/score.ts';
import type { RecoverySampleInput } from '../../src/recover/types.ts';
import { allRules } from '../../src/rules/index.ts';

const toolsFile = new URL('../public/examples/tools.json', import.meta.url);
const correctedFile = new URL('../public/examples/tools-corrected.json', import.meta.url);
const repliesFile = new URL('../../examples/recover/bad-credential.json', import.meta.url);

const engine = new LintEngine(allRules, {});

function describeFindings(file: URL): string {
  const tools = JSON.parse(readFileSync(file, 'utf8')) as MCPTool[];
  const findings = engine.lint(tools);
  const errors = findings.filter(({ severity }) => severity === 'error').length;
  const warnings = findings.filter(({ severity }) => severity === 'warning').length;
  const info = findings.length - errors - warnings;
  return [
    errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : '',
    warnings ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : '',
    info ? `${info} info` : '',
  ].filter(Boolean).join(', ') || 'No findings';
}

export function referenceEvidence(): Plugin {
  return {
    name: 'mcp-lint-reference-evidence',
    transformIndexHtml(html) {
      if (!html.includes('<!-- schema-fixture-findings -->')) return html;

      const fixture = JSON.parse(readFileSync(repliesFile, 'utf8')) as {
        tools: string[];
        samples: RecoverySampleInput[];
      };
      const recovery = scoreRecovery(fixture.samples, { tools: fixture.tools });

      return html
        .replace('<!-- schema-fixture-findings -->', describeFindings(toolsFile))
        .replace('<!-- corrected-fixture-findings -->', describeFindings(correctedFile))
        .replace('<!-- recovery-fixture-findings -->', `${recovery.errors} errors across ${recovery.samples} replies`)
        .replace('<!-- recovery-fixture-passes -->', `${recovery.recoverable} of ${recovery.samples} replies passed the heuristic`);
    },
  };
}
