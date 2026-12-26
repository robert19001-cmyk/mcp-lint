import type {Command} from 'commander';
import {isDeepStrictEqual} from 'node:util';
import {assessResilience, type RecoveryScenario, type ResilienceReport} from '../../outcome/index.js';
import {loadFile} from '../../loaders/file-loader.js';

interface Flags {
  losses: string; maxCalls?: string; before?: string; forbidBlindRisk?: boolean;
  format: string; summary?: boolean; verify?: string;
}
function integer(s: string) {
  if (!/^(0|[1-9][0-9]*)$/.test(s)) throw Error('Expected a non-negative integer.');
  return Number(s);
}
function redacted({candidate,baseline,...metrics}: ResilienceReport) {
  const clean = (x: ResilienceReport['candidate']) => ({
    curve: x.curve, firstFailure: x.firstFailure, worstCaseCalls: x.worstCaseCalls,
    missingTools: x.missing.length, blindRetryRisks: x.blindRetryRisks?.length ?? null,
  });
  return {...metrics,candidate: clean(candidate),baseline: baseline && clean(baseline)};
}

// Only derived numbers and fixed labels may enter a public PR summary.
function markdown(r: ResilienceReport) {
  const { candidate, baseline } = redacted(r);
  const cell = (c: typeof candidate, i: number) => c.curve[i]?.worstCaseCalls ?? 'No plan';
  const lines = [
    '### MCP-Lint · ' + (r.passed ? 'PASS' : 'BLOCK') + (r.change ? ' · ' + r.change : ''),
    '', '| Lost replies (up to) | Baseline calls | Candidate calls |', '|---:|---:|---:|',
    ...Array.from({ length:r.losses+1 }, (_,i) =>
      '| ' + i + ' | ' + (baseline ? cell(baseline,i) : '—') + ' | ' + cell(candidate,i) + ' |'),
    '', 'Worst-case calls within the supplied model. A timeout may hide a completed action or a dropped request.',
    '', 'Blind retry risks in the candidate policy: ' + (candidate.blindRetryRisks ?? 'no policy') + '.',
  ];
  if (r.maxCalls !== null) lines.push('', 'Call budget: ' + r.maxCalls + '.');
  if (r.reasons.length) lines.push('', 'Blocked by ' + r.reasons.join(', ') + '.');
  return lines.join('\n');
}
export function registerResilience(outcome: Command, read: (file: string) => Promise<unknown>) {
  outcome.command('resilience <scenario> <tools>')
    .description('Check recovery under ambiguous timeouts anywhere in a finite workflow')
    .option('--losses <count>', 'Maximum number of lost responses (0–3)', '1')
    .option('--max-calls <count>', 'Fail if the worst-case plan exceeds this call budget')
    .option('--before <file>', 'Compare with an earlier tools snapshot')
    .option('--forbid-blind-risk', 'Reject a policy if a blind retry could enter a forbidden state')
    .option('--summary', 'Omit identifiers, observations and graphs')
    .option('--format <format>', 'json or redacted markdown', 'json')
    .option('--verify <file>', 'Compare a full saved JSON report to a fresh analysis')
    .action(async (model: string, tools: string, flags: Flags) => {
      try {
        if (!['json','markdown'].includes(flags.format) ||
            (flags.verify !== undefined && (flags.summary || flags.format !== 'json')))
          throw Error('Use JSON without --summary to verify.');
        const report = assessResilience(await read(model) as RecoveryScenario, await loadFile(tools), {
          losses: integer(flags.losses), forbidBlindRisk: flags.forbidBlindRisk,
          maxCalls: flags.maxCalls === undefined ? undefined : integer(flags.maxCalls),
          before: flags.before === undefined ? undefined : await loadFile(flags.before),
        });
        let passed = report.passed;
        let output;
        if (flags.verify !== undefined) {
          const verified = isDeepStrictEqual(JSON.parse(JSON.stringify(report)), await read(flags.verify));
          passed = passed && verified;
          output = JSON.stringify({verified,gatePassed:passed});
        } else {
          output = flags.format === 'markdown' ? markdown(report)
            : JSON.stringify(flags.summary ? redacted(report) : report, null, 2);
        }
        process.stdout.write(output + '\n');
        if (!passed) process.exitCode = 2;
      } catch (error) {
        const safe = flags.summary || flags.format === 'markdown';
        process.stderr.write('Resilience: ' + (safe ? 'Invalid input or analysis limit. Review locally.' : (error as Error).message) + '\n');
        process.exitCode = 1;
      }
    });
}
