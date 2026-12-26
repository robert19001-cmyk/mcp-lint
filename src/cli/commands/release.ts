import { appendFile, readFile } from 'node:fs/promises';
import type { Command } from 'commander';
import { loadFile } from '../../loaders/file-loader.js';
import { reviewRecovery, type RecoveryScenario } from '../../outcome/index.js';
import { githubOrigin, verifyRun } from './verify-run.js';

type Review = ReturnType<typeof reviewRecovery>;

function metrics(review: Review) {
  return {
    passed: review.passed,
    calls: review.worstCaseCalls,
    trace: review.trace?.status ?? 'unavailable',
  };
}

// Both policies use the same scenario, timeout count, trace and rates.
// Only the two tool contracts can vary within a comparison.
export function compareReviews(before: Review, after: Review) {
  const reasons = [...after.reasons];
  const a = before.worstCaseCalls, b = after.worstCaseCalls;
  if (a !== null && b !== null && b > a) reasons.push('more-calls');
  const x = before.budget?.worstCaseCents, y = after.budget?.worstCaseCents;
  const cost = x === undefined || y === undefined ? 'unavailable'
    : y > x ? 'higher' : y < x ? 'lower' : 'same';
  if (cost === 'higher') reasons.push('higher-cost');
  return {
    schemaVersion: 1, passed: after.passed && reasons.length === 0,
    losses: after.losses, baseline: metrics(before), candidate: metrics(after), cost, reasons,
  };
}

export function markdown(report: ReturnType<typeof compareReviews>) {
  const { baseline, candidate, cost, losses, reasons } = report;
  return [
    '## MCP-Lint release review · ' + (report.passed ? 'PASS' : 'BLOCK'),
    '',
    '| Modeled check | Baseline | Candidate |',
    '| --- | --- | --- |',
    '| Worst-case calls | ' + (baseline.calls ?? 'no plan') + ' | ' + (candidate.calls ?? 'no plan') + ' |',
    '| Recorded run | ' + baseline.trace + ' | ' + candidate.trace + ' |',
    '',
    'Timeout allowance ' + losses + ' · Worst-case cost change ' + cost,
    '',
    reasons.length ? 'Blocked by ' + reasons.join(', ') + '. Review the failing policy locally with `outcome review`.'
      : 'The candidate passed the supplied model, replay and cost checks.',
    '',
    'Confirm actual server behavior separately.',
    '',
  ].join('\n');
}

interface Options {
  baseline: string;
  costs: string;
  trace: string;
  losses: string;
  github?: boolean;
  format: string;
}

export function registerRelease(outcome: Command, read: (path: string) => Promise<unknown>) {
  outcome.command('release <scenario> <candidate>')
    .description('Compare two contracts on one timeout model, recorded run and rate card')
    .requiredOption('--baseline <file>', 'Reference tool contract')
    .requiredOption('--costs <file>', 'Per-attempt USD cents and optional ceiling')
    .requiredOption('--trace <file>', 'One recorded run')
    .option('--losses <count>', 'Maximum ambiguous timeouts (0–3)', '1')
    .option('--format <format>', 'json or markdown', 'json')
    .option('--github', 'Append Markdown to the Actions step summary and emit a JSON receipt')
    .action(async (model: string, candidate: string, opts: Options) => {
      try {
        if (!/^[0-3]$/.test(opts.losses) || !['json', 'markdown'].includes(opts.format)) throw Error();
        const scenario = await read(model) as RecoveryScenario;
        const inputs = { losses: Number(opts.losses), costs: await read(opts.costs), trace: await read(opts.trace) };
        const before = reviewRecovery(scenario, await loadFile(opts.baseline), inputs);
        const after = reviewRecovery(scenario, await loadFile(candidate), inputs);
        const report = compareReviews(before, after);
        const origin = opts.github ? githubOrigin(process.env) : null;
        if (opts.github) {
          if (!process.env.GITHUB_STEP_SUMMARY || opts.format !== 'json') throw Error();
          await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown(report));
        }
        process.stdout.write(opts.format === 'markdown' ? markdown(report) :
          JSON.stringify({ ...report, origin }) + '\n');
        if (!report.passed) process.exitCode = 2;
      } catch {
        process.stderr.write('Release review unavailable. Check inputs, model limits and Actions context.\n');
        process.exitCode = 1;
      }
    });

  outcome.command('verify-run <receipt>')
    .description('Check a release receipt against GitHub Actions run and artifact metadata')
    .requiredOption('--repo <owner/name>', 'Expected repository')
    .requiredOption('--run <id>', 'Expected GitHub Actions run ID')
    .requiredOption('--branch <name>', 'Expected branch')
    .requiredOption('--commit <sha>', 'Expected full commit SHA')
    .action(async (file: string, opts) => {
      try {
        const verified = await verifyRun(await readFile(file), opts);
        process.stdout.write(JSON.stringify({ verified }) + '\n');
        if (!verified) process.exitCode = 2;
      } catch {
        process.stderr.write('Verification unavailable. Check inputs and GitHub Actions read access.\n');
        process.exitCode = 1;
      }
    });
}
