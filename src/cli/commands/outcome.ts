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

export function registerOutcomeCommand(program: Command): void {
  const outcome = program.command('outcome')
    .description('Analyze a supplied finite model of tool outcomes');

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
