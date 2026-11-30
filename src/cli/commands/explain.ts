import type { Command } from 'commander';
import { allRules } from '../../rules/index.js';
import type { Rule } from '../../core/rule.js';
import chalk from 'chalk';
import { RESPONSE_RULES } from '../../responses/validate.js';

export function renderResponseRule(id: string, rule: { severity: string; category: string; description: string }): string {
  return [
    '',
    chalk.bold(`Rule: ${chalk.cyan(id)}`),
    `Severity:  ${rule.severity === 'error' ? chalk.red(rule.severity) : chalk.yellow(rule.severity)}`,
    `Applies:   recorded tools/call results (mcp-lint responses)`,
    `Evidence:  ${rule.category === 'spec' ? 'MCP spec 2025-11-25 / 2026-07-28, server/tools' : 'quality heuristic'}`,
    '',
    chalk.bold('Description'),
    rule.description,
    '',
  ].join('\n');
}

const FIX_DETAIL = {
  safe: 'mcp-lint fix writes this.',
  review: 'mcp-lint fix lists this and does not write it.',
  manual: 'You edit this yourself. mcp-lint fix does not write it.',
} as const;

const EVIDENCE_LABEL = {
  spec: 'spec violation (MCP or JSON Schema 2020-12)',
  client: 'documented client limit',
  heuristic: 'quality heuristic',
  unverified: 'unverified client claim',
} as const;

export function renderExplain(rule: Rule): string {
  const lines: string[] = [];
  lines.push('');
  lines.push(chalk.bold(`Rule: ${chalk.cyan(rule.id)}`));
  lines.push(`Severity:  ${rule.severity === 'error' ? chalk.red(rule.severity) : chalk.yellow(rule.severity)}`);
  lines.push(`Clients:   ${rule.clients.join(', ')}`);
  if (rule.fixClass) {
    const color = rule.fixClass === 'safe' ? chalk.green : chalk.yellow;
    lines.push(`Fix:       ${color(rule.fixClass)}`);
    lines.push(FIX_DETAIL[rule.fixClass]);
  } else {
    lines.push(`Fix:       ${chalk.dim('none')}`);
  }
  lines.push('');
  lines.push(chalk.bold('Description'));
  lines.push(rule.description);

  if (rule.docs) {
    lines.push('');
    lines.push(chalk.bold('Why'));
    lines.push(rule.docs.why);

    lines.push('');
    lines.push(chalk.bold('Bad example'));
    lines.push(JSON.stringify(rule.docs.badExample, null, 2));

    lines.push('');
    lines.push(chalk.bold('Good example'));
    lines.push(JSON.stringify(rule.docs.goodExample, null, 2));

    if (rule.docs.fixNote) {
      lines.push('');
      lines.push(chalk.bold('Change'));
      lines.push(rule.docs.fixNote);
    }
  } else {
    lines.push('');
    lines.push(chalk.dim('No additional documentation available for this rule.'));
  }

  if (rule.evidence) {
    const e = rule.evidence;
    lines.push('');
    lines.push(chalk.bold('Evidence'));
    lines.push(`Category:   ${EVIDENCE_LABEL[e.category]}`);
    lines.push(`Confidence: ${e.confidence}`);
    if (e.specVersion) lines.push(`Spec:       MCP ${e.specVersion}`);
    if (e.client) lines.push(`Client:     ${e.client}`);
    lines.push(`Verified:   ${e.verifiedAt}`);
    lines.push(e.basis);
    for (const source of e.sources) lines.push(chalk.dim(`  ${source}`));
  }

  lines.push('');
  return lines.join('\n');
}

export function registerExplainCommand(program: Command): void {
  program
    .command('explain <rule-id>')
    .description('Show documentation and examples for a rule')
    .option('--no-color', 'Disable terminal colors')
    .action((ruleId: string, options: { color: boolean }) => {
      if (!options.color) chalk.level = 0;

      const rule = allRules.find((r) => r.id === ruleId);
      const response = (RESPONSE_RULES as Record<string, (typeof RESPONSE_RULES)[keyof typeof RESPONSE_RULES]>)[ruleId];
      if (!rule && response) {
        process.stdout.write(renderResponseRule(ruleId, response));
        return;
      }

      if (!rule) {
        const available = allRules.map((r) => `  ${r.id}`).join('\n');
        process.stderr.write(
          `Unknown rule "${ruleId}".\n\nAvailable rules:\n${available}\n`,
        );
        process.exit(2);
      }

      process.stdout.write(renderExplain(rule));
    });
}
