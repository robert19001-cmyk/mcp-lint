import { registerRelease } from "./release.js";
import {registerReview} from './review.js';
import { registerResilience } from './resilience.js';
import { isDeepStrictEqual } from 'node:util';
import { loadFile } from '../../loaders/file-loader.js';
import { recoveryGate, learnRecovery, checkRecordings, type RecordingConfig, auditRecovery, diffRecovery, type RecoveryScenario, type RecoveryDiff, type RecoveryAudit } from '../../outcome/index.js';
import { readFile } from 'node:fs/promises';
import type { Command } from 'commander';
import { assessOutcomeInput, outcomeTraceInput, planOutcomeInput, verifyOutcomeInput } from '../../outcome/trace-input.js';

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'), (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('Numbers must be finite.');
    }
    return value;
  });
}

async function readTrace(file: string) {
  return outcomeTraceInput.parse(await readJson(file));
}

interface ReportOptions { verify?: string; summary?: boolean }

function summarize(report: RecoveryDiff | RecoveryAudit) {
  if ('cuts' in report) {
    return {
      status: report.status, evaluated: report.evaluations, fields: report.fields.length,
      criticalSets: report.cuts.map(cut => cut.hide),
    };
  }
  return {
    status: report.status, beforeSteps: report.before.recovery.worstCaseSteps,
    afterSteps: report.after.recovery.worstCaseSteps, removed: report.removed, added: report.added,
    search: report.repair.status, restoreOptions: report.repair.solutions.map(item => item.restore),
  };
}

async function emitComparison(report: RecoveryDiff | RecoveryAudit, options: ReportOptions, failed: boolean) {
  if (options.summary && options.verify !== undefined) throw new Error('Verification needs the full report.');
  const saved = options.verify;
  const verified = saved === undefined ? undefined
    : isDeepStrictEqual(JSON.parse(JSON.stringify(report)), await readJson(saved));
  const output = verified === undefined ? (options.summary ? summarize(report) : report)
    : { verified, gatePassed: !failed && verified };
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  if (failed || verified === false) process.exitCode = 2;
}

export function registerOutcomeCommand(program: Command): void {
  const outcome = program.command('outcome')
    .description('Analyze a supplied finite model of tool outcomes');
  registerResilience(outcome, readJson);
  registerReview(outcome, readJson);
  registerRelease(outcome, readJson);

  outcome.command('gate <scenario> <before-tools> <after-tools> <holdout>')
    .description('Require a plan, complete field audit and matching held-out evidence')
    .option('--fail-on <risk>', 'Reject critical singletons or any critical set (single|any)', 'single')
    .action(async (model: string, before: string, after: string, holdout: string, options: {failOn: 'single'|'any'}) => {
      try {
        const report = recoveryGate(await readJson(model) as RecoveryScenario,
          await loadFile(before), await loadFile(after), await readJson(holdout), options.failOn);
        process.stdout.write(JSON.stringify(report, null, 2) + '\n');
        if (!report.passed) process.exitCode = 2;
      } catch {
        process.stderr.write('Outcome gate: invalid input or computation error. Check individual commands locally.\n');
        process.exitCode = 1;
      }
    });

  outcome.command('learn <settings> <recordings>')
    .description('Draft a recovery model from independently labeled MCP exchanges')
    .action(async (settings: string, file: string) => {
      try {
        const draft = learnRecovery(await readJson(settings) as RecordingConfig, await readJson(file));
        process.stdout.write(JSON.stringify(draft, null, 2) + '\n');
      } catch (error) {
        process.stderr.write('Outcome learn: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });

  outcome.command('holdout <scenario> <recordings>')
    .description('Fail on unmodeled observations, effects or missing edge coverage')
    .action(async (scenario: string, file: string) => {
      try {
        const result = checkRecordings(await readJson(scenario) as RecoveryScenario, await readJson(file));
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
        if (result.status !== 'matched') process.exitCode = 2;
      } catch (error) {
        process.stderr.write('Outcome holdout: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });

  outcome.command('diff <scenario> <before-tools> <after-tools>')
    .description('Compare recovery guarantees across two saved MCP tool lists')
    .option('--summary', 'Omit model states, observation values and proof graphs')
    .option('--verify <report>', 'Recompute the evidence and check an exact saved JSON report')
    .action(async (scenario: string, before: string, after: string, options: ReportOptions) => {
      try {
        const report = diffRecovery(await readJson(scenario) as RecoveryScenario, await loadFile(before), await loadFile(after));
        await emitComparison(report, options, !report.after.recovery.guaranteed);
      } catch (error) {
        process.stderr.write('Outcome diff: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });

  outcome.command('audit <scenario> <tools>')
    .description('Find single fields and pairs whose loss would prevent guaranteed recovery')
    .option('--fail-on <level>', 'Fail on single points of failure or any minimal cut (single|any)')
    .option('--summary', 'Omit model states, observation values and proof graphs')
    .option('--verify <report>', 'Recompute the evidence and check an exact saved JSON report')
    .action(async (scenario: string, tools: string, options: ReportOptions & { failOn?: string }) => {
      try {
        if (options.failOn !== undefined && !['single', 'any'].includes(options.failOn)) {
          throw new Error('Use --fail-on single or --fail-on any.');
        }
        const report = auditRecovery(await readJson(scenario) as RecoveryScenario, await loadFile(tools));
        const failed = report.status !== 'complete' || report.cuts.some(cut =>
          options.failOn === 'any' || (options.failOn === 'single' && cut.hide.length === 1));
        await emitComparison(report, options, failed);
      } catch (error) {
        process.stderr.write('Outcome audit: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });

  outcome.command('trace <file>')
    .description('Read a JSON model and recorded actions, then print a JSON goal assessment')
    .option('--require-goal', 'Exit 2 unless the observations confirm the goal')
    .action(async (file: string, options: { requireGoal?: boolean }) => {
      try {
        const assessment = assessOutcomeInput(await readTrace(file));
        process.stdout.write(JSON.stringify(assessment, null, 2) + '\n');
        if (options.requireGoal && assessment.status !== 'goal-confirmed') process.exitCode = 2;
      } catch (error) {
        process.stderr.write('Outcome trace: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });

  outcome.command('plan <file>')
    .description('Plan recovery from the states consistent with a recorded trace')
    .option('--require-strategy', 'Exit 2 unless the model guarantees recovery from the end of the trace')
    .action(async (file: string, options: { requireStrategy?: boolean }) => {
      try {
        const plan = planOutcomeInput(await readTrace(file));
        process.stdout.write(JSON.stringify(plan, null, 2) + '\n');
        if (options.requireStrategy && !plan.recovery?.guaranteed) process.exitCode = 2;
      } catch (error) {
        process.stderr.write('Outcome plan: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });

  outcome.command('verify <trace-file> <plan-file>')
    .description('Verify a saved strategy or counterexample against the model and trace')
    .option('--require-strategy', 'Exit 2 unless the saved strategy verifies')
    .action(async (traceFile: string, planFile: string, options: { requireStrategy?: boolean }) => {
      try {
        const input = await readTrace(traceFile);
        const plan = await readJson(planFile);
        const result = verifyOutcomeInput(input, plan);
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
        if (!result.verified || (options.requireStrategy && !result.guaranteed)) process.exitCode = 2;
      } catch (error) {
        process.stderr.write('Outcome verify: ' + (error as Error).message + '\n');
        process.exitCode = 1;
      }
    });
}
